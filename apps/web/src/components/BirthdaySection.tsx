import type { ResultPerson } from "@/helpers/yalemojiOrdering";
import styles from "./birthdaysection.module.scss";
import PeopleGrid from "./PeopleGrid";
import YaleMojiLink from "./YaleMojiLink";

export default function BirthdaySection({ people, hasHiddenPeople, cards }: {
	people: ResultPerson[];
	hasHiddenPeople: boolean;
	cards: boolean;
}) {
	if(!people.length && !hasHiddenPeople) return null;
	return <PeopleGrid people={people} sectionTitle="Birthdays Today" layout={cards ? "deck" : "classic"}
		loadMoreFunction={() => {}} hasReachedEnd endCard={hasHiddenPeople && (
			<div className={styles.preview}>
				<div className={styles.card_stack} aria-hidden="true"><span /></div>
				<div className={styles.preview_content}>
					<h3>See all birthdays today</h3>
					<YaleMojiLink className={styles.create_link} href="https://yalemoji.com/create"
						target="_blank" rel="noopener noreferrer">Create your Yalemoji</YaleMojiLink>
				</div>
			</div>
		)} />;
}
