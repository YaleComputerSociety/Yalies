import styles from "./yalemojibackground.module.scss";

export default function YaleMojiBackground({ url, className = "" }: { url: string; className?: string }) {
	return <span className={`${styles.background} ${className}`} aria-hidden="true">
		<span className={styles.paint} style={{ backgroundImage: `url(${JSON.stringify(url)})` }} />
	</span>;
}
