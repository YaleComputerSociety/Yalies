import styles from "../about/about.module.scss";

export default function WhatsNew() {
	return <div id={styles.about_page}>
		<h1>What’s new in Yalies v4</h1>
		<h2>Search in your own words</h2>
		<p>Try <strong>CS majors in BK</strong> in the search box. Press Enter to apply the
			Computer Science and Berkeley College filters. Tap a college, major or location
			on someone’s card to keep them first while you explore other matches.</p>
		<h2>Browse by card</h2>
		<p>Swipe through today’s birthdays, meet people in your residential college and
			browse results by class year. Choose Classic in the <a href="/">options below the search box</a>
			to return to the original grid.</p>
		<h2>Make your card yours</h2>
		<p>Visit <a href="/profile">your profile</a> to set up a YaleMoji or request a correction.</p>
		<h2>Remember who you met</h2>
		<p>Save people to <a href="/saved">private lists</a> and add a note to remind yourself where you met.</p>
		<p><a href="/history">Meet the team behind Yalies</a></p>
	</div>;
}
