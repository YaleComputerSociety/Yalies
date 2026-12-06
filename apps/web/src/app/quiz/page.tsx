"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { API, Person, YALE_COLLEGE } from "yalies-shared";
import { API_URL } from "@/consts";
import QuizCard from "@/components/QuizCard";
import Searchbar from "@/components/Searchbar";
import Filters from "@/components/Filters";
import { getHomeCache } from "@/hooks/useHomeCache";
import { refreshSavedLists, useSavedLists } from "@/hooks/useSavedLists";
import { applyQuizSearch, parseQuizSearch } from "@/helpers/searchQuery";
import { adaptiveFormat, targetKey, updateAdaptiveStreak, acceptsFieldAnswer, makeStages, clueValue, cycleField, QUIZ_FIELDS, type FieldStates, type StageQuestion } from "@/helpers/quiz";
import styles from "./quiz.module.scss";

const defaults = { school: [YALE_COLLEGE] };

export default function QuizPage() {
	const [filters, setFilters] = useState<Record<string, string[]>>(defaults);
	const [query, setQuery] = useState("");
	const [appliedQuery, setAppliedQuery] = useState("");
	const [appliedText, setAppliedText] = useState("");
	const [typedFields, setTypedFields] = useState<string[]>([]);
	const [streaks, setStreaks] = useState<Record<string, number>>({});
	const [searchMode, setSearchMode] = useState<"full_name" | "initials">("full_name");
	const [source, setSource] = useState("filters");
	const lists = useSavedLists();
	const [fieldStates, setFieldStates] = useState<FieldStates>({ name: "quizzed", picture: "given", college: "given", year: "given", birthday: "given" });
	const includedFields = QUIZ_FIELDS.filter(f => fieldStates[f.key] && fieldStates[f.key] !== "excluded").map(f => f.key);
	const [format, setFormat] = useState("mcq");
	const [listId, setListId] = useState("saved");
	const [ended, setEnded] = useState(false);
	const pool = useRef<Person[]>([]);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState("");
	const [listError, setListError] = useState("");
	const [questions, setQuestions] = useState<StageQuestion[]>([]);
	const [index, setIndex] = useState(0);
	const [answers, setAnswers] = useState<{ answer: string; correct: boolean; format: "mcq" | "frq" }[]>([]);
	const [answer, setAnswer] = useState("");
	const [poolSize, setPoolSize] = useState(0);
	const controller = useRef<AbortController | null>(null);
	const heading = useRef<HTMLHeadingElement>(null);
	useEffect(() => {
		const cache = getHomeCache();
		if(cache) {
			const applied = applyQuizSearch(cache.query, cache.searchMode, cache.filters);
			setFilters(applied.filters); setQuery(cache.query); setAppliedText(cache.query);
			setAppliedQuery(applied.query); setSearchMode(applied.searchMode); setTypedFields(applied.typedFields);
		}
		refreshSavedLists().catch(() => setListError("Saved lists could not be loaded. Refresh the page to try again."));
		return () => controller.current?.abort();
	}, []);
	useEffect(() => { if(questions.length) heading.current?.focus(); }, [index, questions]);
	const applySearch = () => {
		const applied = applyQuizSearch(query, "full_name", filters, typedFields);
		setFilters(applied.filters); setAppliedQuery(applied.query); setSearchMode(applied.searchMode);
		setTypedFields(applied.typedFields); setAppliedText(query);
	};
	const updateFilters = (updates: Record<string, string[]>) => {
		setFilters(previous => ({ ...previous, ...updates }));
		setTypedFields(previous => previous.filter(field => !(field in updates)));
	};
	function nextQuestion() {
		if(index + 1 === questions.length) {
			const next = makeStages(pool.current, fieldStates);
			// Avoid an immediate repeat when starting a new shuffled round.
			if(next.length > next[0].stages && next[0].person === questions[index].person) next.push(...next.splice(0, next[0].stages));
			setQuestions(previous => [...previous, ...next]);
		}
		setIndex(i => i + 1); setAnswer("");
	}

	async function start() {
		controller.current?.abort();
		const request = new AbortController();
		controller.current = request;
		if(!Object.values(fieldStates).includes("given") || !Object.values(fieldStates).includes("quizzed")) { setError("Select at least one blue Given field and one red Quizzed field."); return; }
		setLoading(true); setError("");
		try {
			const parsed = parseQuizSearch(appliedQuery, searchMode, filters);
			const body = source === "filters"
				? { query: parsed.queryActual || null, searchMode: parsed.resolvedSearchMode, filters: parsed.filterObject, exclude_filters: parsed.excludedFilterObject }
				: { filters: listId === "saved" ? { is_saved: ["true"] } : { saved_list: [listId] } };
			const people: Person[] = [];
			for(let page = 0; ; page++) {
				const response = await fetch(`${API_URL}${API.people}`, {
					method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
					body: JSON.stringify({ ...body, page, page_size: 100 }), signal: request.signal,
				});
				if(!response.ok) throw new Error(response.status === 401 ? "Please log in from the directory, then return to Quiz." : response.status === 403 ? "You do not have access to these people." : "Could not load people. Please try again.");
				const batch: Person[] = await response.json();
				if(!Array.isArray(batch)) throw new Error("Unexpected response. Please try again.");
				people.push(...batch);
				if(batch.length < 100) break;
			}
			if(request.signal.aborted) return;
			const next = makeStages(people, fieldStates);
			const eligible = Array.from(new Set(next.map(q => q.person)));
			if(!next.length) throw new Error("No people have the information required for this clue. Try another group or select more fields.");
			if(format !== "frq" && next.some(q => q.choices.length < 2)) throw new Error("This group needs more distinct answers for multiple choice. Try typed answers or a larger group.");
			pool.current = eligible; setStreaks({}); setEnded(false); setPoolSize(eligible.length); setQuestions(next); setIndex(0); setAnswers([]); setAnswer("");
		} catch(e) {
			if(!request.signal.aborted) setError(e instanceof Error ? e.message : "Could not start quiz.");
		} finally { if(!request.signal.aborted) setLoading(false); }
	}
	const question = questions[index];
	const result = answers[index];
	const currentFormat = result?.format ?? (format === "adaptive" ? adaptiveFormat(question ? streaks[targetKey(question.person)] : 0) : format === "frq" ? "frq" : "mcq");
	function submit(value: string, skipped = false) {
		if(answers[index] || (!skipped && !value.trim())) return;
		const correct = !skipped && acceptsFieldAnswer(questions[index].accepted, questions[index].target, value);
		setAnswer(value);
		setAnswers(previous => [...previous, { answer: value, correct, format: currentFormat }]);
		if(format === "adaptive") setStreaks(previous => updateAdaptiveStreak(previous, questions[index].person, correct));
	}
	const targetLabel = QUIZ_FIELDS.find(f => f.key === question?.target)?.label || "";
	const fieldAnswer = (value: string) => question?.target === "picture" ? <img className={styles.answerPhoto} src={value} alt="Picture answer" /> : value;
	const score = answers.filter(a => a.correct).length;
	return <main className={styles.page}>
		<header><p className={styles.eyebrow}>GET TO KNOW YOUR PEOPLE</p><h1 ref={heading} tabIndex={-1}>{questions.length ? ended ? "Quiz complete" : `What is the ${targetLabel.toLowerCase()}?` : "Quiz"}</h1></header>
		{!questions.length ? <section className={styles.panel}>
			<p>Choose a group, pick your clues, and practice putting names to faces.</p>
			<fieldset disabled={loading}>
				<div className={styles.sourceModes} role="group" aria-label="Choose people from">
					<button className={styles.control} type="button" aria-pressed={source === "filters"} onClick={() => setSource("filters")}>Choose Directory Filters</button>
					<button className={styles.control} type="button" aria-pressed={source === "lists"} onClick={() => setSource("lists")}>Lists</button>
				</div>
				{source === "lists" ? <>
					<label>Choose a list<select className={styles.control} value={listId} onChange={e => setListId(e.target.value)}><option value="saved">All saved people</option>{lists.lists.map(list => <option key={list.id} value={list.id}>{list.name} ({list.count})</option>)}</select></label>
					{listError && <p role="status">{listError}</p>}
				</> : <div className={styles.directorySearch}>
					<div className={styles.searchRow}>
						<Searchbar wrapperClassName={styles.searchInput} value={query} onChange={e => setQuery(e.target.value)} onClear={() => setQuery("")} onSubmit={applySearch} placeholder="Search Yalies · try BK '29" />
						<button type="button" className={styles.control} onClick={applySearch}>Apply</button>
					</div>
					{query !== appliedText && <p className={styles.searchHint} role="status">Press Enter or Apply to update the filters.</p>}
					<Filters filters={filters} setFilterValue={(key, values) => updateFilters({ [key]: values })} setFilterValues={updateFilters} reset={() => { setFilters(defaults); setQuery(""); setAppliedQuery(""); setAppliedText(""); setTypedFields([]); setSearchMode("full_name"); }} filtersAreDefault={Object.entries(filters).every(([key, values]) => key === "school" ? values.length === 1 && values[0] === YALE_COLLEGE : values.length === 0) && !appliedQuery} open />
				</div>}
				<fieldset className={styles.fieldPicker}>
					<legend>Choose clues and quiz targets</legend>
					<div className={styles.stateLegend}><span>□ Excluded</span><span data-state="given">✓ Blue · Given</span><span data-state="quizzed">? Red · Quizzed</span></div>
					<div className={styles.fieldOptions}>{QUIZ_FIELDS.map(field => {
						const state = fieldStates[field.key] || "excluded";
						const next = state === "excluded" ? "Given" : state === "given" ? "Quizzed" : "Excluded";
						return <button type="button" key={field.key} className={`${styles.control} ${styles.fieldOption}`} data-state={state}
							aria-label={`${field.label}: ${state}. Click to set ${next}.`}
							onClick={() => setFieldStates(previous => cycleField(previous, field.key, format === "frq"))}>
							<span aria-hidden="true">{state === "given" ? "✓" : state === "quizzed" ? "?" : "□"}</span><span>{field.label}<small>{state === "excluded" ? "Excluded" : state === "given" ? "Given" : "Quizzed"}</small></span>
						</button>;
					})}</div>
				</fieldset>
				<div className={styles.settings}>

					<label>Answers<select className={styles.control} value={format} onChange={e => {
						const next = e.target.value; setFormat(next);
						if(next !== "frq") setFieldStates(previous => {
							let kept = false; return Object.fromEntries(QUIZ_FIELDS.map(f => {
								let state = previous[f.key] || "excluded";
								if(state === "quizzed") { if(kept) state = "excluded"; kept = true; }
								return [f.key, state];
							})) as FieldStates;
						});
					}}><option value="mcq">Multiple choice</option><option value="frq">Typed answers (multiple targets)</option><option value="adaptive">Adaptive · Multiple choice to typed</option></select></label>
				</div>
				{format === "adaptive" && <p>Each person starts with multiple choice. Two consecutive correct answers for that person unlock typed answers. An incorrect answer or skip returns that person to multiple choice.</p>}
				<p>Practice for as long as you like. Each round reshuffles your group. Select End quiz to see your results.</p>
				<button className={`${styles.control} ${styles.primary}`} onClick={start}>Start quiz</button>
			</fieldset>
			{loading && <p role="status">Loading the full group… <button className={styles.control} onClick={() => { controller.current?.abort(); setLoading(false); }}>Cancel</button></p>}
			{error && <p role="alert">{error}</p>}
		</section> : !ended && question ? <section className={styles.panel}>
			<div className={styles.progress}><span>Stage {question.stage} of {question.stages} · {poolSize} people · {score} correct</span><button className={`${styles.control} ${styles.endQuiz}`} onClick={() => setEnded(true)}>End quiz</button></div>
			<QuizCard person={question.person} fields={[...question.visible, ...(result ? [question.target] : [])]} includedFields={includedFields} />
			{question.accepted.length > 1 && <p>Any answer consistent with the visible clues is accepted.</p>}
			{format === "adaptive" && <p>Adaptive · {currentFormat === "mcq" ? "Multiple choice" : "Typed answer"}</p>}
			{(currentFormat === "mcq" || question.target === "picture") ? <div className={styles.choices}>{question.choices.map(choice => <button key={choice} disabled={!!result} onClick={() => submit(choice)} className={`${styles.control} ${result && acceptsFieldAnswer(question.accepted, question.target, choice) ? styles.correct : result?.answer === choice ? styles.incorrect : ""}`}>{fieldAnswer(choice)}</button>)}</div> : <form onSubmit={e => { e.preventDefault(); submit(answer); }}><label>{targetLabel}<input className={styles.control} key={index} autoComplete="off" value={answer} disabled={!!result} onChange={e => setAnswer(e.target.value)} /></label><button className={`${styles.control} ${styles.primary}`} disabled={!!result || !answer.trim()}>Check answer</button></form>}
			{result ? <div role="status" className={styles.feedback}><h2>{result.correct ? "Correct!" : "Keep practicing"}</h2><div className={styles.choices}>{Array.from(new Set(question.accepted.map(p => clueValue(p, question.target)))).map(value => <div key={value}>{fieldAnswer(value)}</div>)}</div><p>Score: {score} / {answers.length}</p><button className={`${styles.control} ${styles.primary}`} onClick={nextQuestion}>{question.stage < question.stages ? "Next field" : "Next person"}</button></div> : <button className={styles.control} onClick={() => submit("Skipped", true)}>Skip and reveal</button>}
		</section> : <section className={styles.panel}>
			<h2>{score} / {answers.length} correct</h2><p>{answers.length ? Math.round(score / answers.length * 100) : 0}% · {QUIZ_FIELDS.filter(field => fieldStates[field.key] === "quizzed").map(field => field.label).join(" · ")}</p>
			{answers.some(a => !a.correct) && <><h3>Review missed answers</h3><ul>{questions.slice(0, answers.length).map((q, i) => !answers[i].correct && <li key={i}>{QUIZ_FIELDS.find(f => f.key === q.target)?.label}: {q.target === "picture" ? "Picture" : Array.from(new Set(q.accepted.map(p => clueValue(p, q.target)))).join(" / ")} — your answer: {q.target === "picture" && answers[i].answer !== "Skipped" ? "Selected picture" : answers[i].answer}</li>)}</ul></>}
			<button className={`${styles.control} ${styles.primary}`} onClick={() => setQuestions([])}>Set up another quiz</button><Link href="/">Back to directory</Link>
		</section>}
	</main>;
}
