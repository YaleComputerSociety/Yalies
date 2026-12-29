import styles from "./about.module.scss";
import { Lexend_Deca } from "next/font/google";
import Team from "./Team";

const logoFont = Lexend_Deca({ subsets: ["latin"] });

export default function AboutPage() {
	return (
		<>
			<div id={styles.about_page} className={logoFont.className}>
				<h1>About</h1>
				<p className={styles.intro}>
					Yalies is a website that provides data on the Yale Student Body.
					It combines data from <a href="https://students.yale.edu/facebook/">Yale Face Book</a> and <a href="https://directory.yale.edu/">Yale Directory</a>,
					with enhanced design, user experience, and security. It uses only data that Yale makes public.
				</p>

				<div className={styles.section}>
					<p><a href="/whats-new">What’s new</a> · <a href="/history">Yalies history</a></p>
					<Team />
					<h2>Sponsors</h2>
					<p>
						A special thank you to our sponsors, who help fund the essential infrastructure
						for Yalies and other Y/CS products, keeping them free for everyone.
						Learn more about our sponsors on the{" "}
						<a href="https://yalecomputersociety.org/">Yale Computer Society website</a>.
					</p>
				</div>
			</div>
		</>
	);
}
