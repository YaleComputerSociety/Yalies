import Team from "../about/Team";
import styles from "../about/about.module.scss";

export default function History() {
	return <div id={styles.about_page}>
		<h1>History of Yalies</h1>
		<p>Erik Boesen ’24 built the first Yalies to bring Yale’s student directories together.
			Eric Yoon created the second version, followed by Matei Coldea’s third.</p>
		<p>Yavin Fickel created Yalies v4. The directory now includes personal lists,
			profile corrections and YaleMojis. <a href="/whats-new">Explore what’s new</a>.</p>
		<Team />
	</div>;
}
