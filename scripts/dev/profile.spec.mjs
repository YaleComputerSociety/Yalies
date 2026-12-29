import { expect, test } from "@playwright/test";
import { ALLOWED_MAJORS, API, PIPELINE_API } from "yalies-shared";

const web = "http://127.0.0.1:3000";
const dashboard = "http://127.0.0.1:3021";
const student = { netid: "demo1", first_name: "Alex", last_name: "Lee", major: "History" };

// Allow local page assets only. No test reads or writes a real profile.
async function intercept(page, responses, submit) {
  await page.route("**/*", route => {
    const request = route.request();
    const { origin, pathname } = new URL(request.url());
    if (request.method() !== "GET") return submit(route, pathname);
    if (Object.hasOwn(responses, pathname)) return route.fulfill({ json: responses[pathname] });
    if (pathname.startsWith("/v3/") || pathname.startsWith("/api/")) return route.fulfill({ json: {} });
    return [web, dashboard].includes(origin) ? route.continue() : route.abort();
  });
}

const profileResponses = {
  [API.filters]: { address_country: ["United States", "Canada"] },
  [API.profileMeFull]: { profile: { netid: student.netid }, person: student },
  [API.profileMeDiscoveryStats]: { searches_this_week: 3, unique_searchers: 2 },
  [API.profileMeYaleMoji]: { netid: student.netid, yalemoji: {
    version: 1, png_url: "/no_image.png", svg_url: "/logo.svg", background_url: "/logo.svg",
  } },
  ["/v3/notifications"]: [],
  [API.savedLists]: { lists: [], default_list_id: null, total: 0 },
  [API.profileMeSetup]: { points: 5, yalemoji_set: true, discovery_profile: {} },
};

async function openForm(page, onSubmit = route => route.abort()) {
  await intercept(page, profileResponses, (route, path) => path === API.profileMeChangeRequest ? onSubmit(route) : route.abort());
  await page.goto(web + "/profile");
  const gear = page.getByRole("button", { name: "Request Info Update" });
  await expect(gear).toHaveAttribute("aria-haspopup", "dialog");
  await expect(page.getByRole("button", { name: "Delete Profile" })).toHaveCount(0);
  await gear.click();
  const form = page.getByRole("dialog", { name: "Request Info Update" });
  await expect(form).toBeVisible();
  const major = form.getByRole("combobox", { name: "Major" });
  return { form, major, submit: form.getByRole("button", { name: /^(Submit Request|Update Major|Submitting)/ }) };
}

for (const [layout, width, height] of [["desktop", 1280, 800], ["mobile", 375, 667]]) {
  test(`${layout} form keeps scroll lock and picker position while searching`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const { form, major, submit } = await openForm(page);
    await expect(form.locator("input")).toHaveCount(6);
    for (const label of ["City", "State", "Country", "First Name", "Last Name"]) {
      await expect(form.getByLabel(label, { exact: true })).toBeVisible();
    }
    await expect(submit).toBeDisabled();
    await expect(page.locator("html")).toHaveCSS("overflow-y", "hidden");
    const initial = await major.boundingBox();
    await major.click();
    const list = form.getByRole("listbox");
    const options = list.getByRole("option");
    await expect(options).toHaveCount(86);
    expect(await options.evaluateAll(items => items.map(item => item.title))).toEqual(ALLOWED_MAJORS);
    await expect(options.locator("svg")).toHaveCount(86);
    const menu = await list.boundingBox();
    await major.fill("no such major");
    await expect(form.getByRole("status")).toHaveText("No matching majors");
    await major.press("Enter");
    await expect(submit).toBeDisabled();
    await major.fill("pHYsics");
    await expect(options.first()).toHaveText("Physics");
    expect((await list.boundingBox()).y).toBe(menu.y);
    await major.press("Enter");
    await expect(submit).toBeDisabled();
    await options.first().click();
    await expect(major).toHaveValue("Physics");
    await expect(submit).toHaveText("Update Major");
    expect(await major.boundingBox()).toEqual(initial);
    await major.click();
    await expect(list.getByRole("option", { selected: true })).toHaveCount(1);
    await major.fill("Economics");
    await form.getByRole("heading", { name: "Request Info Update" }).click();
    await expect(major).toHaveValue("Physics");
    await expect(list).toBeHidden();
    await form.getByRole("button", { name: "Clear major" }).click();
    await expect(submit).toBeDisabled();
    await form.getByRole("button", { name: "Close" }).click();
    await expect(form).toBeHidden();
    await expect(page.locator("html")).not.toHaveCSS("overflow-y", "hidden");
  });
}

for (const [kind, changes, response, label, message] of [
  ["major", { major: "Economics" }, { published_major: "Economics", request_id: null },
    "Update Major", "Your major has been updated."],
  ["text", { address: "New Haven", address_state: "CT", address_country: "United States" }, { published_major: null, request_id: 1 },
    "Submit Request (3 fields)", "Your changes were submitted for review."],
  ["mixed", { major: "Economics", address: "New Haven", address_state: "CT", address_country: "United States", last_name: "Chen" }, { published_major: "Economics", request_id: 2 },
    "Submit Request (4 fields)", "Your major has been updated. Your other changes were submitted for review."],
]) {
  test(`${kind} submission counts review fields and shows only the relevant confirmation`, async ({ page }) => {
    const posts = [];
    const { form, major, submit } = await openForm(page, route => {
      posts.push(route.request().postDataJSON());
      return route.fulfill({ json: response, status: response.request_id ? 201 : 200 });
    });
    await form.getByLabel("First Name").fill("   ");
    await expect(submit).toBeDisabled();
    if (changes.address) {
      await form.getByLabel("City").fill("  New Haven  ");
      await expect(form.getByLabel("Country", { exact: true })).toHaveValue("United States");
      await expect(submit).toBeDisabled();
      await form.getByLabel("State", { exact: true }).fill("CT");
      await form.getByRole("option", { name: "Connecticut", exact: true }).click();
    }
    if (changes.last_name) await form.getByLabel("Last Name").fill("Chen");
    if (changes.major) {
      await major.click();
      await form.getByRole("option", { name: "Econ", exact: true }).click();
      await expect(major).toHaveValue("Econ");
    }
    await expect(submit).toHaveText(label);
    await submit.click();
    await expect(form).toBeHidden();
    expect(posts).toEqual([{ requested_changes: changes }]);
    await expect(page.getByText(message, { exact: true })).toBeVisible();
    const cardMajor = page.getByText(changes.major ?? "History", { exact: true });
    await expect(cardMajor).toBeVisible();
    await expect(cardMajor.locator("..").locator("svg")).toHaveAttribute("data-icon", changes.major ? "chart-line" : "book");
    await expect(page.getByText("Alex Lee", { exact: true })).toBeVisible();
  });
}

test("changing to a non-U.S. country removes both domestic fields from the request", async ({ page }) => {
  const posts = [];
  const { form, submit } = await openForm(page, route => {
    posts.push(route.request().postDataJSON());
    return route.fulfill({ status: 201, json: { request_id: 1, published_major: null } });
  });
  const country = form.getByLabel("Country", { exact: true });
  const city = form.getByLabel("City", { exact: true });
  const state = form.getByLabel("State", { exact: true });
  for (const field of [country, city, state]) await expect(field).toHaveValue("");
  await state.fill("conn");
  await form.getByRole("option", { name: "Connecticut" }).click();
  await expect(country).toHaveValue("United States");
  await expect(submit).toBeDisabled();
  await city.fill("Hartford");
  await expect(submit).toBeEnabled();
  await country.fill("can");
  await form.getByRole("option", { name: "Canada" }).click();
  await expect(city).toHaveCount(0);
  await expect(state).toHaveCount(0);
  await submit.click();
  await expect(form).toBeHidden();
  expect(posts).toEqual([{ requested_changes: { address_country: "Canada" } }]);
});

test("pending submissions cannot repeat and a failed request retains the draft", async ({ page }) => {
  const pending = Promise.withResolvers();
  let calls = 0;
  const { form, submit } = await openForm(page, async route => {
    calls++;
    await pending.promise;
    return route.fulfill({ status: 503, body: "Please retry" });
  });
  await form.getByLabel("City").fill("Hartford");
  await form.getByLabel("State", { exact: true }).fill("CT");
  await form.getByRole("option", { name: "Connecticut", exact: true }).click();
  await submit.click();
  await expect(submit).toBeDisabled();
  await expect(form.getByRole("button", { name: "Cancel" })).toBeDisabled();
  await page.keyboard.press("Enter");
  pending.resolve();
  await expect(form.getByRole("alert")).toHaveText("Please retry");
  await expect(form.getByLabel("City")).toHaveValue("Hartford");
  await expect(submit).toBeEnabled();
  expect(calls).toBe(1);
});

async function openReview(page, changes) {
  const request = {
    id: 7, requester_name: "Alex Lee", requester_netid: student.netid, target_netid: student.netid,
    status: "pending", created_at: "2026-12-01T12:00:00Z", requested_changes: changes,
  };
  const decisions = [];
  await intercept(page, {
    [PIPELINE_API.authMe]: { authenticated: true, isAdmin: true, netid: "admin1" },
    [PIPELINE_API.databaseOverview]: {
      totalStudents: 1, ycStudents: 1, withNetid: 1, withImage: 0, withEmail: 0, withLocation: 0,
      years: [], colleges: [], schools: [], locations: [],
    },
    [PIPELINE_API.databaseChangeRequests]: { requests: [request], page: 1, pendingCount: 1, total: 1 },
  }, (route, path) => {
    if (path !== PIPELINE_API.databaseChangeRequest(request.id)) return route.abort();
    decisions.push(route.request().postDataJSON());
    return route.fulfill({ json: { ...request, status: "approved" } });
  });
  await page.goto(dashboard + "/database/");
  await page.getByRole("button", { name: /Change Requests/ }).click();
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Review Change Request" })).toBeVisible();
  return decisions;
}

test("admins can correct submitted fields and clear locations, but required names block approval", async ({ page }) => {
  const decisions = await openReview(page, { first_name: "Alex", last_name: "Lee", address_state: "CT" });
  await expect(page.getByPlaceholder("Enter a correction")).toHaveCount(3);
  const approve = page.getByRole("button", { name: /^Approve/ });
  for (const name of ["First Name", "Last Name"]) {
    const input = page.getByRole("textbox", { name: new RegExp(name) });
    const original = await input.inputValue();
    await input.fill("   ");
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await expect(input).toHaveAccessibleDescription(name + " cannot be blank.");
    await expect(approve).toBeDisabled();
    await expect(page.getByRole("button", { name: "Deny" })).toBeEnabled();
    await input.fill(original);
  }
  await page.getByRole("textbox", { name: /First Name/ }).fill("  Alexis  ");
  await page.getByRole("textbox", { name: /State/ }).fill("");
  await expect(approve).toHaveText("Approve (Modified)");
  await approve.click();
  await expect(approve).toBeHidden();
  expect(decisions).toEqual([{ status: "approved", modified_changes: {
    first_name: "Alexis", last_name: "Lee", address_state: null,
  } }]);
});

test("photo approval has its own message and sends no text corrections", async ({ page }) => {
  const decisions = await openReview(page, { image: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" });
  await expect(page.getByPlaceholder("Enter a correction")).toHaveCount(0);
  await expect(page.getByText("No current photo")).toBeVisible();
  await page.getByPlaceholder(/sent to the user/).fill("Looks good");
  const approve = page.getByRole("button", { name: "Approve", exact: true });
  await approve.click();
  await expect(approve).toBeHidden();
  expect(decisions).toEqual([{ status: "approved", admin_notes: "Looks good" }]);
});

test.describe("touch input", () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });

  test("a long major stays left aligned and carries its colored icon onto the profile", async ({ page }) => {
    const choice = "Computer Science & Mathematics";
    const { form, major, submit } = await openForm(page, route => route.fulfill({
      json: { published_major: route.request().postDataJSON().requested_changes.major, request_id: null },
    }));
    const initial = await major.boundingBox();
    await major.tap();
    await major.fill("computer science");
    const option = form.getByRole("option", { name: "CS & Math", exact: true });
    const icon = option.locator("svg");
    await expect(icon).toHaveAttribute("data-icon", "chart-column");
    const color = await icon.evaluate(element => getComputedStyle(element).color);
    await option.tap();
    await expect(major).toHaveValue("CS & Math");
    expect(await major.boundingBox()).toEqual(initial);
    const selected = form.getByText("CS & Math", { exact: true }).locator("..").locator("svg");
    await expect(selected).toHaveCSS("color", color);
    const inset = (await selected.boundingBox()).x - initial.x;
    expect(inset).toBeGreaterThan(0);
    expect(inset).toBeLessThan(24);
    await submit.tap();
    await expect(form).toBeHidden();
    const profileIcon = page.getByText(choice, { exact: true }).locator("..").locator("svg");
    await expect(profileIcon).toHaveAttribute("data-icon", "chart-column");
    await expect(profileIcon).toHaveCSS("color", color);
  });
});

for (const width of [1280, 375]) {
  test(`information switches align with settings and save only the selected field at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const person = { ...student, college: "Berkeley", year: 2026, school: "Yale College",
      major: "Anthropology", address: "New Haven, CT, United States", address_state: "CT", address_country: "United States" };
    const visibility = { major: true, location: true };
    const responses = { ...profileResponses, [API.profileMeFull]: {
      profile: { netid: student.netid, directory_visibility: visibility }, person,
    } };
    const saves = [];
    await intercept(page, responses, (route, path) => {
      if (path === API.profileMe) {
        return route.fulfill({ json: { ...responses[API.profileMeFull].profile, ...route.request().postDataJSON() } });
      }
      if (path !== API.profileMeVisibility) return route.abort();
      const body = route.request().postDataJSON();
      saves.push(body);
      if (body.field === "location" && body.visible) return route.fulfill({ status: 500 });
      visibility[body.field] = body.visible;
      return route.fulfill({ json: visibility });
    });
    await page.goto(web + "/profile");
    const card = page.getByRole("region", { name: "Your information" });
    await expect(card.getByRole("switch")).toHaveCount(2);
    const yalemoji = page.getByRole("switch", { name: "Show my Yalemoji on my profile" });
    await expect(yalemoji).toHaveCSS("width", "28px");
    await expect(yalemoji).toHaveCSS("height", "16px");
    await page.evaluate(() => document.fonts.ready);
    const gear = await card.getByRole("button", { name: "Request Info Update" }).boundingBox();
    const style = locator => locator.evaluate(el => [getComputedStyle(el).color, getComputedStyle(el).fontWeight]);
    const reference = await style(card.getByText("Berkeley", { exact: true }));
    expect(reference[1]).toBe("600");
    expect(await style(card.getByText("Class of 2026"))).toEqual(reference);
    const toggle = field => card.getByRole("switch", { name: `Show my ${field} publicly` });
    await expect(toggle("school")).toHaveCount(0);
    expect(await style(card.getByText(person.school, { exact: true }))).toEqual(reference);
    for (const [field, value] of Object.entries({ major: person.major, location: "New Haven, CT" })) {
      const text = card.getByText(value, { exact: true });
      expect(await style(text)).toEqual(reference);
      await expect(toggle(field)).toBeChecked();
      // Read both boxes in one frame, even if a neighboring section is still loading.
      const { box, row } = await text.evaluate(label => ({
        box: label.parentElement.querySelector('[role="switch"]').getBoundingClientRect().toJSON(),
        row: label.getBoundingClientRect().toJSON(),
      }));
      expect(box.height).toBeLessThanOrEqual(row.height);
      expect(box.width).toBe(gear.width);
      expect(Math.abs(box.x + box.width / 2 - gear.x - gear.width / 2)).toBeLessThan(1);
      expect(Math.abs(box.y + box.height / 2 - row.y - row.height / 2)).toBeLessThan(1);
      expect(row.x + row.width).toBeLessThan(box.x);
    }
    await toggle("major").click();
    await expect(toggle("major")).not.toBeChecked();
    const majorText = card.getByText(person.major, { exact: true });
    await expect(majorText).toHaveCSS("font-weight", "400");
    await expect(majorText).not.toHaveCSS("color", reference[0]);
    const caption = page.getByText("Show my Yalemoji on my profile", { exact: true });
    expect(await style(caption)).toEqual(reference);
    await yalemoji.click();
    await expect(yalemoji).not.toBeChecked();
    await expect.poll(() => style(caption)).toEqual(await style(majorText));
    await yalemoji.click();
    await expect(yalemoji).toBeChecked();
    await expect.poll(() => style(caption)).toEqual(reference);
    expect(saves).toEqual([{ field: "major", visible: false }]);
    await page.reload();
    await expect(toggle("major")).not.toBeChecked();
    await toggle("location").click();
    await expect(toggle("location")).not.toBeChecked();
    await toggle("major").click();
    await expect(toggle("major")).toBeChecked();
    await expect.poll(() => style(majorText)).toEqual(reference);
    await expect(toggle("location")).not.toBeChecked();
    await toggle("location").click();
    await expect(card.getByRole("alert")).toContainText("Could not confirm location visibility");
    await expect(toggle("location")).not.toBeChecked();
  });
}

for (const [width, columns] of [[390, 1], [900, 3], [1280, 4]]) {
  test(`directory at ${width}px has finite ID rows and remembers Classic`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const college = "Berkeley College";
    const people = Array.from({ length: columns + 1 }, (_, i) => ({
      ...student, netid: "peer" + i, first_name: "Alex" + i, year: 2028 + i % 2, college,
      yalemoji: profileResponses[API.profileMeYaleMoji].yalemoji,
    }));
    await intercept(page, {
      ...profileResponses,
      [API.filters]: { school: ["Yale College"], year: [2028, 2029], college: [college], major: ["History"] },
      [API.profileMeFull]: { profile: { netid: student.netid }, person: { ...student, college } },
    }, (route, path) => path === API.people ? route.fulfill({ json: people }) : route.abort());
    await page.goto(web);
    const compact = width <= 1024;
    if (compact) await page.getByLabel("Directory options").click();
    await expect(page.getByRole("button", { name: /feeling lucky/i })).toHaveCount(0);
    await page.getByRole("button", { name: "Cards", exact: true }).click();
    const birthdays = page.getByRole("region", { name: "Birthdays Today" });
    await expect(page.getByRole("region", { name: "People in Berkeley College" })).toBeVisible();
    const cards = birthdays.locator("[data-yalemoji-expanded]");
    await expect(cards).toHaveCount(columns + 1);
    const box = await cards.first().boundingBox();
    expect(box.width / box.height).toBeCloseTo(53.98 / 85.6, 2);
    expect((await birthdays.boundingBox()).width).toBeCloseTo(columns * box.width + (columns - 1) * 16, 0);
    if (columns === 1) {
      const behind = await cards.nth(1).boundingBox();
      expect(behind.y).toBeLessThan(box.y);
      expect(behind.width).toBeLessThan(box.width);
      expect(behind.x).toBeLessThan(box.x + box.width);
      await expect(birthdays.getByText("1 / 2")).toBeVisible();
    }
    const next = birthdays.getByRole("button", { name: /Next cards/ });
    await next.click();
    await expect(next).toBeDisabled();
    if (columns === 1) {
      await expect(birthdays.getByText("2 / 2")).toBeVisible();
      expect((await cards.nth(1).boundingBox()).width).toBeCloseTo(box.width, 0);
    }
    await birthdays.getByRole("button", { name: /Previous cards/ }).click();
    await expect(next).toBeEnabled();
    const input = page.getByRole("searchbox", { name: "Search Yalies" });
    await input.fill("Alex");
    await input.press("Enter");
    await expect(page.getByRole("region", { name: "Class of 2029" })).toBeVisible();
    await expect(birthdays).toHaveCount(0);
    const classic = page.getByRole("button", { name: "Classic", exact: true });
    await classic.click();
    await page.reload();
    if (compact) await page.getByLabel("Directory options").click();
    await expect(page.getByRole("button", { name: "Cards", exact: true })).toBeVisible();
  });
}

test("Composer decorates original text and card filters keep the clicked person first", async ({ page }) => {
  const college = "Berkeley College";
  const major = "Computer Science";
  const alex = { ...student, college, major, year: 2029 };
  const peer = { ...alex, first_name: "Sam", netid: "demo2" };
  let last;
  await intercept(page, {
    ...profileResponses,
    [API.filters]: { school: ["Yale College"], year: [2029], college: [college], major: [major] },
  }, (route, path) => {
    if (path === API.peopleListMatches) return route.fulfill({ json: { netids: [], count: 0 } });
    if (path !== API.people) return route.abort();
    const body = route.request().postDataJSON();
    if (body.filters?.birth_month) return route.fulfill({ json: [] });
    last = body;
    return route.fulfill({ json: body.query ? [alex] : [peer, alex] });
  });
  await page.goto(web);
  await page.getByRole("button", { name: "Cards", exact: true }).click();
  await expect(page.getByRole("group", { name: "Search mode" })).toHaveCount(0);
  const input = page.getByRole("searchbox", { name: "Search Yalies" });
  await input.fill("Girls in berekely");
  await expect(input).toHaveText("Girls in berekely");
  await expect(input.locator("span")).toHaveCount(0);
  await input.press("Space");
  await expect(input.locator("span")).toHaveCount(1);
  await expect(input.locator('[data-field="college"]')).toHaveText("in berekely");
  await input.fill("People not in Franklin");
  await input.press("Space");
  await expect(input.locator("[data-excluded]")).toHaveText("not in Franklin");
  await input.fill("CS Majors in BK");
  await input.press("Enter");
  await expect.poll(() => last).toMatchObject({
    submission: "CS Majors in BK", natural: true, query: null, filters: { major: [major], college: [college] },
  });
  await expect(input).toHaveText("CS Majors in BK");
  await input.fill("Alex studying CS");
  await input.press("Enter");
  await expect.poll(() => last?.query).toBe("Alex");
  await page.getByRole("button", { name: "Filter by Berkeley College" }).first().click();
  await expect.poll(() => last).toMatchObject({ query: null, filters: { major: [major], college: [college] } });
  const matches = page.getByRole("region", { name: "Similar people" });
  await expect(matches.getByRole("heading", { level: 3 })).toHaveText(["Alex Lee", "Sam Lee"]);
});

test("composer accepts hints, explains hometowns, and prevents mixed name modes", async ({ page }) => {
  let last;
  await intercept(page, { ...profileResponses, [API.filters]: { school: ["Yale College"] } }, (route, path) => {
    if (path === API.peopleListMatches) return route.fulfill({ json: { netids: [], count: 0 } });
    if (path !== API.people) return route.abort();
    const body = route.request().postDataJSON();
    if (body.submission) last = body;
    return route.fulfill({ json: [] });
  });
  await page.goto(web);
  const input = page.getByRole("searchbox");
  await input.fill("td");
  await expect(input).toHaveAttribute("data-suggestion", " college");
  await expect(input.locator("[data-field]")).toHaveCount(0);
  await input.fill("td ");
  await expect(input).toHaveAttribute("data-suggestion", "college");
  await input.press("Enter");
  await expect(input).toHaveText("td college");
  await input.fill("td init");
  await input.press("Enter");
  await expect(input).toHaveText("td initials");
  await expect.poll(() => last).toMatchObject({ searchMode: "initials", query: "td" });
  await input.fill("people without cs major ");
  const phrase = input.locator('[data-field="major"]');
  await expect(phrase).toHaveText("without cs major");
  await expect(phrase.locator("strong")).toHaveText(["without", "major"]);
  await page.getByRole("button", { name: /Edit major/ }).click();
  await page.getByRole("button", { name: "Invert", exact: true }).click();
  await expect(input).toHaveText("people cs major");
  await page.getByRole("button", { name: /Edit major/ }).click();
  await page.getByRole("button", { name: "Invert", exact: true }).click();
  await expect(input).toHaveText("people without cs major");
  await page.getByRole("button", { name: /Edit major/ }).click();
  await page.getByLabel("Filter phrase").fill("econ major");
  await page.getByRole("dialog", { name: "Edit filter" }).getByText("Save").click();
  await expect(input).toHaveText("people econ major");
  await expect.poll(() => last?.filters).toMatchObject({ major: ["Economics"] });
  await input.fill("grand rapids mi");
  await input.press("Enter");
  await page.getByRole("button", { name: /Edit city, state/ }).click();
  const popup = page.getByRole("dialog", { name: "Edit filter" });
  await expect(popup).toContainText("Grand Rapids, MI");
  await popup.getByText("Invert").click();
  await expect.poll(() => last?.exclude_filters).toMatchObject({ city_state: ["Grand Rapids, MI"] });
  await input.fill("Alex or YF initials ");
  const issue = page.getByRole("search").locator("p[role=status]");
  await expect(issue).toBeVisible();
  const before = last;
  await input.press("Enter");
  await expect(issue).toBeVisible();
  expect(last).toBe(before);
  await input.fill("alex chen berkeley bro");
  await input.press("Enter");
  await expect.poll(() => last?.filters).toMatchObject({ name: ["alex chen", "bro"], college: ["Berkeley College"] });
});

for (const control of ["Clear search", "Remove"]) {
  test(`${control} empties a search that became one tag @safari`, async ({ page }) => {
    await intercept(page, profileResponses, (route, path) =>
      path === API.peopleListMatches ? route.fulfill({ json: { netids: [], count: 0 } })
        : path === API.people ? route.fulfill({ json: [] }) : route.abort());
    await page.goto(web);
    const input = page.getByRole("searchbox", { name: "Search Yalies" });
    await input.click();
    // Typing leaves the caret after two nodes. Submitting merges them into one.
    await page.keyboard.type("people i might know");
    await page.keyboard.press("Enter");
    await expect(input.locator("span")).toHaveText("people i might know");
    if (control === "Remove") await page.locator("[data-filter-icon]").click();
    await page.getByRole("button", { name: control, exact: true }).click();
    await expect(input).toHaveText("");
    await expect(input).toBeFocused();
    await page.keyboard.type("Alex");
    await expect(input).toHaveText("Alex");
  });
}

test("card photos stay one size while long details shrink to fit @safari", async ({ page }) => {
  const people = [
    { major: "History", address: "New Haven, CT" },
    { major: "Russ, E Eur & Eurasian Studies", address: "London, United Kingdom" },
    { major: "Near Eastern Languages & Civs", address: "San Buenaventura (Ventura), CA", year: 2028, college: "Visiting International Student" },
  ].map((details, i) => ({ netid: "fit" + i, first_name: "Christopher", last_name: "Venkataraman", college: "Berkeley College",
    college_code: i < 2 ? "BK" : undefined, year: 2029, birth_month: 9, birth_day: 27, email: "a@example.com", ...details }));
  await page.addInitScript(() => localStorage.setItem("yalies-view", "cards"));
  await intercept(page, profileResponses, (route, path) => {
    if (path !== API.people) return route.abort();
    const { filters } = route.request().postDataJSON();
    return route.fulfill({ json: filters?.birth_month || filters?.college ? [] : people });
  });
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(web);
    const cards = page.locator("[data-yalemoji-expanded]");
    await expect(cards).toHaveCount(people.length);
    const read = () => cards.evaluateAll(all => all.map(card => {
      const body = card.querySelector("h3").parentElement;
      const [head, name, chips, contacts] = body.children;
      return {
        photo: head.offsetHeight,
        clear: chips.offsetTop >= name.offsetTop + name.offsetHeight - 1
          && chips.offsetTop + chips.offsetHeight <= contacts.offsetTop + 1 && body.scrollHeight <= body.clientHeight + 1,
        text: parseFloat(getComputedStyle(chips.firstElementChild).fontSize),
      };
    }));
    await expect.poll(async () => (await read()).every(card => card.clear)).toBe(true);
    const [short, long, longest] = await read();
    expect(new Set([short.photo, long.photo, longest.photo]).size).toBe(1);
    expect(long.text).toBeLessThan(short.text);
    expect(longest.text).toBeGreaterThan(8);
  }
});

test("the search sits in the desktop navbar and folds its options on phones @safari", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await intercept(page, profileResponses, (route, path) =>
    path === API.people ? route.fulfill({ json: [] }) : route.abort());
  for (const width of [1280, 360]) {
    const desktop = width > 1024;
    await page.setViewportSize({ width, height: 800 });
    await page.goto(web);
    const composer = page.getByRole("search");
    await expect(composer).toHaveCount(1);
    await expect(composer.getByRole("button", { name: "Search", exact: true })).toHaveCount(0);
    await expect(page.getByRole("navigation").getByRole("search")).toHaveCount(desktop ? 1 : 0);
    const input = composer.getByRole("searchbox");
    await expect(input).toHaveAttribute("enterkeyhint", "search");
    const height = async () => (await composer.boundingBox()).height;
    const closed = await height();

    await composer.getByRole("button", { name: "Try “People in Berkeley”" }).click();
    await expect(input).toHaveText("People in Berkeley");
    await expect(input).toBeFocused();
    expect(await height()).toBeCloseTo(closed, 0);

    // The filter popup must open above the sticky navbar.
    await input.press("Enter");
    await page.locator("[data-filter-icon]").click();
    await page.getByRole("dialog", { name: "Edit filter" }).getByRole("button", { name: "Remove" }).click();
    await expect(input).toHaveText("People");
    await page.keyboard.type("Alex");
    await composer.getByRole("button", { name: "Clear search" }).click();
    await expect(input).toHaveText("");

    const add = composer.getByRole("button", { name: "Add all to list" });
    const cards = composer.getByRole("button", { name: "Cards", exact: true });
    const options = composer.getByRole("button", { name: "Directory options" });
    if (desktop) {
      await expect(options).toHaveCount(0);
      await expect(add).toBeVisible();
      await expect(cards).toBeVisible();
      continue;
    }
    expect(closed).toBeLessThan(60);
    await expect(add).toBeHidden();
    await options.click();
    await expect(options).toHaveAttribute("aria-expanded", "true");
    await expect(add).toBeVisible();
    await expect(cards).toBeVisible();
    expect(await height()).toBeGreaterThan(closed + 30);
    await page.keyboard.press("Escape");
    await expect(cards).toBeHidden();
    await expect.poll(height).toBeCloseTo(closed, 0);
  }
});
