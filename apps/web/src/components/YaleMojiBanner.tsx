"use client";

import { useEffect, useState } from "react";
import YaleMojiLink from "./YaleMojiLink";
import styles from "./yalemojibanner.module.scss";

export default function YaleMojiBanner({ visible }: { visible: boolean }) {
	const [loaded, setLoaded] = useState(false);

	useEffect(() => {
		let frame: number;
		const onLoad = () => { frame = requestAnimationFrame(() => setLoaded(true)); };
		if(document.readyState === "complete") onLoad();
		else window.addEventListener("load", onLoad, { once: true });
		return () => {
			cancelAnimationFrame(frame);
			window.removeEventListener("load", onLoad);
		};
	}, []);

	const open = loaded && visible;
	return (
		<div className={styles.banner} data-open={open} aria-hidden={!open}>
			<div className={styles.clip}>
				<div className={styles.content}>
					<YaleMojiLink className={styles.link} href="https://yalemoji.com/create?ref=yalies" target="_blank" rel="noopener noreferrer" tabIndex={open ? 0 : -1}>
						<span className={styles.description}>Your avatar across Yale</span>
						<span className={styles.action}>Make your Yalemoji <span aria-hidden="true">↗</span></span>
					</YaleMojiLink>
				</div>
			</div>
		</div>
	);
}
