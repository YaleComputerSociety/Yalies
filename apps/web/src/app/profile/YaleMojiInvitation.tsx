import { useEffect, useState } from "react";
import { API, type YaleMojiPortrait } from "yalies-shared";
import { API_URL } from "@/consts";
import YaleMojiLink from "@/components/YaleMojiLink";
import birthday from "@/components/birthdaysection.module.scss";
import styles from "./invitation.module.scss";

function Portrait({ src, label }: YaleMojiPortrait) {
	const [loaded, setLoaded] = useState(false);
	return <div className={styles.portrait} data-loaded={loaded}>
		<img src={src} alt="" loading="eager" onLoad={() => setLoaded(true)} />
		<span>{label}</span>
	</div>;
}

async function loadPortraits(signal: AbortSignal): Promise<YaleMojiPortrait[]> {
	const options = { signal, credentials: "include", cache: "no-store" } as const;
	if(process.env.NODE_ENV === "development") {
		const preview = await fetch("/api/yalemoji/preview", options);
		if(preview.ok) return preview.json();
	}
	const response = await fetch(API_URL + API.profileYaleMojiPortraits, options);
	return response.ok ? response.json() : [];
}

export default function YaleMojiInvitation({ className }: { className: string }) {
	const [portraits, setPortraits] = useState<YaleMojiPortrait[]>([]);
	useEffect(() => {
		const controller = new AbortController();
		loadPortraits(controller.signal).then(data => {
			if(!controller.signal.aborted) setPortraits(data);
		}).catch(() => { /* Keep the invitation usable without the decorative portraits. */ });
		return () => controller.abort();
	}, []);

	return <main className={`${styles.invitation} ${className}`}>
		<div className={styles.grid} aria-hidden="true">
			{portraits.map(portrait => <Portrait key={portrait.src} {...portrait} />)}
		</div>
		<section className={styles.message} aria-labelledby="invitation-title">
			<h1 id="invitation-title">Join thousands on Yalemoji</h1>
			<p>With a Yalemoji, you can change your picture, update Yalies info, access discovery insights, and more.</p>
			<YaleMojiLink className={birthday.create_link} href="https://yalemoji.com/editor?ref=yalies" target="_blank" rel="noopener noreferrer">
				Create your Yalemoji
			</YaleMojiLink>
		</section>
	</main>;
}
