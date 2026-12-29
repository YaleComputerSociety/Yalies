#!/usr/bin/env bash
# One-time, repeatable setup that lets GitHub Actions deploy main without stored keys.
# Requires a Google Cloud project owner (gcloud) and a repository admin (gh).
set -euo pipefail
export CLOUDSDK_CORE_PROJECT=yalies
REPO=YaleComputerSociety/Yalies
REPO_ID="$(gh api "repos/$REPO" --jq .id)"
NUMBER="$(gcloud projects describe yalies --format='value(projectNumber)')"
RUNTIME="$NUMBER-compute@developer.gserviceaccount.com"
DEPLOYER=github-deploy@yalies.iam.gserviceaccount.com
POOL=github
PROVIDER=yalies-main
SECRET=yalies-search-log-key

gcloud services enable sts.googleapis.com iamcredentials.googleapis.com

gcloud iam service-accounts describe "$DEPLOYER" >/dev/null 2>&1 ||
  gcloud iam service-accounts create github-deploy --display-name='GitHub Actions production deploy'
# New service accounts can take a few seconds to become visible to IAM.
for attempt in {1..12}; do
  gcloud iam service-accounts describe "$DEPLOYER" >/dev/null 2>&1 && break
  sleep 5
done
for role in run.admin cloudfunctions.admin firebasehosting.admin firebase.viewer serviceusage.serviceUsageConsumer; do
  gcloud projects add-iam-policy-binding yalies --member="serviceAccount:$DEPLOYER" --role="roles/$role" --condition=None >/dev/null
done
gcloud artifacts repositories add-iam-policy-binding cloud-run-source-deploy --location=us-central1 \
  --member="serviceAccount:$DEPLOYER" --role=roles/artifactregistry.writer >/dev/null
# Both services run as the default compute account, so deploying them requires acting as it.
gcloud iam service-accounts add-iam-policy-binding "$RUNTIME" \
  --member="serviceAccount:$DEPLOYER" --role=roles/iam.serviceAccountUser >/dev/null

# Only the checks workflow, on main, in the production environment, can sign in.
gcloud iam workload-identity-pools describe "$POOL" --location=global >/dev/null 2>&1 ||
  gcloud iam workload-identity-pools create "$POOL" --location=global --display-name='GitHub Actions'
CONDITION="assertion.repository_id == '$REPO_ID' && assertion.ref == 'refs/heads/main' && assertion.environment == 'production' && assertion.workflow_ref == '$REPO/.github/workflows/checks.yml@refs/heads/main'"
ACTION=create-oidc
gcloud iam workload-identity-pools providers describe "$PROVIDER" --workload-identity-pool="$POOL" --location=global >/dev/null 2>&1 && ACTION=update-oidc
gcloud iam workload-identity-pools providers "$ACTION" "$PROVIDER" --workload-identity-pool="$POOL" --location=global \
  --issuer-uri=https://token.actions.githubusercontent.com \
  --attribute-mapping='google.subject=assertion.sub,attribute.repository_id=assertion.repository_id' \
  --attribute-condition="$CONDITION"
gcloud iam service-accounts add-iam-policy-binding "$DEPLOYER" --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/$NUMBER/locations/global/workloadIdentityPools/$POOL/attribute.repository_id/$REPO_ID" >/dev/null

# Persistent search encryption key. Never replaced once it exists.
gcloud secrets describe "$SECRET" >/dev/null 2>&1 ||
  openssl rand -hex 32 | tr -d '\n' | gcloud secrets create "$SECRET" --replication-policy=automatic --data-file=-
gcloud secrets add-iam-policy-binding "$SECRET" --member="serviceAccount:$RUNTIME" --role=roles/secretmanager.secretAccessor >/dev/null

# Leave an existing environment alone so reviewers added later are kept.
if ! gh api "repos/$REPO/environments/production" >/dev/null 2>&1; then
  gh api -X PUT "repos/$REPO/environments/production" --input - >/dev/null \
    <<<'{"deployment_branch_policy":{"protected_branches":false,"custom_branch_policies":true}}'
fi
gh api "repos/$REPO/environments/production/deployment-branch-policies" --jq '.branch_policies[].name' | grep -qx main ||
  gh api -X POST "repos/$REPO/environments/production/deployment-branch-policies" -f name=main >/dev/null
gh variable set GCP_WIF_PROVIDER --repo "$REPO" --env production \
  --body "projects/$NUMBER/locations/global/workloadIdentityPools/$POOL/providers/$PROVIDER"
gh variable set GCP_DEPLOY_ACCOUNT --repo "$REPO" --env production --body "$DEPLOYER"

echo 'Ready. Turn on delivery with: gh variable set PRODUCTION_CD --body enabled'
