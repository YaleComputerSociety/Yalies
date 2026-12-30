import { useEffect, useRef } from "react";
import styles from "./splash.module.scss";

// Stream from beyond the top/right edges to beyond the left/bottom edges.
// Each grain keeps its own speed and lane along a cubic curve.
const paths = [
	[302, -75, 228, 230, 68, 28, -95, 235],
	[1090, 316, 840, 547, 660, 656, 270, 795],
];

function curve(path: number[], t: number, axis: number) {
	const u = 1 - t;
	return u ** 3 * path[axis] + 3 * u * u * t * path[axis + 2]
		+ 3 * u * t * t * path[axis + 4] + t ** 3 * path[axis + 6];
}

export default function DustRibbons({ dark }: { dark: boolean }) {
	const base = useRef<HTMLCanvasElement>(null);
	const ref = useRef<HTMLCanvasElement>(null);
	useEffect(() => {
		const canvas = ref.current!;
		const still = base.current!;
		const ctx = canvas.getContext("2d");
		const background = still.getContext("2d");
		if(!ctx || !background) return;
		const reduce = matchMedia("(prefers-reduced-motion: reduce)");
		let frame = 0, previous = 0, time = 0;
		let width = 0, height = 0;
		// Most of the dust is stationary. Paint that layer only on resize,
		// leaving a sparse stream of individual grains to move over it.
		const grains = Array.from({ length: 42000 }, () => ({
			path: Math.random() < .33 ? 0 : 1,
			phase: Math.random(),
			speed: .007 + Math.random() * .005,
			lane: (Math.random() + Math.random() - 1) * 103,
			size: .65 + Math.random() * .64,
		}));

		// Use the same lane coordinates for the opaque core and its dusty edges.
		function point(index: number, t: number, lane: number) {
			const path = paths[index];
			let x = curve(path, t, 0) + lane * (index ? .57 : .4);
			let y = curve(path, t, 1) + lane * .84;
			if(height > width) {
				if(index) y = 700 - (700 - y) * .81;
				else { x *= 1.15; y *= .65; }
			}
			return [x * width / 1000, y * height / 700] as const;
		}

		function paint(target: CanvasRenderingContext2D, moving: boolean) {
			target.clearRect(0, 0, width, height);
			if(!moving) {
				target.globalAlpha = 1;
				target.fillStyle = dark ? "#102e53" : "#00356b";
				for(let band = 0; band < paths.length; band++) {
					target.beginPath();
					for(let i = 0; i <= 100; i++) target.lineTo(...point(band, i / 100, -59));
					for(let i = 100; i >= 0; i--) target.lineTo(...point(band, i / 100, 59));
					target.closePath();
					target.fill();
				}
			}
			target.fillStyle = dark ? "#356598" : "#285580";
			target.globalAlpha = moving ? .88 : .66;
			const count = Math.round(grains.length * Math.min(1, width * height / 1050000));
			const split = Math.floor(count * .16);
			const end = moving ? split : count;
			for(let i = moving ? 0 : split; i < end; i++) {
				const grain = grains[i];
				const t = (grain.phase + grain.speed * time) % 1;
				target.fillRect(...point(grain.path, t, grain.lane), grain.size, grain.size);
			}
		}

		function render(now: number) {
			time += Math.min(50, now - previous) / 1000;
			previous = now;
			paint(ctx!, true);
			if(!reduce.matches && !document.hidden) frame = requestAnimationFrame(render);
		}
		function reset() {
			cancelAnimationFrame(frame);
			width = canvas.clientWidth;
			height = canvas.clientHeight;
			const scale = Math.min(devicePixelRatio, 2);
			still.width = canvas.width = width * scale;
			still.height = canvas.height = height * scale;
			ctx!.scale(scale, scale);
			background!.scale(scale, scale);
			paint(background!, false);
			previous = performance.now();
			render(previous);
		}
		const observer = new ResizeObserver(reset);
		observer.observe(canvas);
		reduce.addEventListener("change", reset);
		document.addEventListener("visibilitychange", reset);
		return () => {
			cancelAnimationFrame(frame);
			observer.disconnect();
			reduce.removeEventListener("change", reset);
			document.removeEventListener("visibilitychange", reset);
		};
	}, [dark]);
	return <>
		<canvas ref={base} className={styles.ribbons} aria-hidden="true" />
		<canvas ref={ref} className={styles.ribbons} aria-hidden="true" />
	</>;
}
