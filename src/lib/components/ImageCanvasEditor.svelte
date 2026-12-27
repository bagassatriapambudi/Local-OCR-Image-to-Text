<script lang="ts">
	import type { NormalizedRect, OcrWord, PreprocessSettings } from '../types/ocr';
	import { loadImageElement, renderPreprocessedCanvas } from '../utils/imagePreprocess';

	interface Props {
		imageUrl: string;
		settings: PreprocessSettings;
		crop: NormalizedRect | null;
		words: OcrWord[];
		ocrImageWidth: number;
		ocrImageHeight: number;
		showBoxes: boolean;
		showOriginal: boolean;
		cropMode: boolean;
		boxesStale: boolean;
		onCropChange: (crop: NormalizedRect | null) => void;
	}

	let {
		imageUrl,
		settings,
		crop,
		words,
		ocrImageWidth,
		ocrImageHeight,
		showBoxes,
		showOriginal,
		cropMode,
		boxesStale,
		onCropChange
	}: Props = $props();

	let canvasEl: HTMLCanvasElement | undefined = $state();
	let loadedImg = $state<HTMLImageElement | null>(null);
	let renderWidth = $state(1);
	let renderHeight = $state(1);
	let loadError = $state<string | null>(null);
	let hoveredWord = $state<OcrWord | null>(null);

	// Pointer drag state for ROI crop
	let dragStart = $state<{ x: number; y: number } | null>(null);
	let dragCurrent = $state<{ x: number; y: number } | null>(null);

	let activeCrop = $derived.by(() => {
		if (dragStart && dragCurrent) {
			const x = Math.min(dragStart.x, dragCurrent.x);
			const y = Math.min(dragStart.y, dragCurrent.y);
			const width = Math.abs(dragCurrent.x - dragStart.x);
			const height = Math.abs(dragCurrent.y - dragStart.y);
			return { x, y, width, height };
		}
		return crop;
	});

	$effect(() => {
		const url = imageUrl;
		let cancelled = false;
		loadError = null;

		loadImageElement(url)
			.then((img) => {
				if (!cancelled) loadedImg = img;
			})
			.catch((err) => {
				if (!cancelled) {
					loadedImg = null;
					loadError = err instanceof Error ? err.message : 'Failed to load image.';
				}
			});

		return () => {
			cancelled = true;
		};
	});

	$effect(() => {
		if (!loadedImg || !canvasEl) return;

		const renderSettings: PreprocessSettings = showOriginal
			? {
					...settings,
					grayscale: false,
					contrast: 0,
					brightness: 0,
					useThreshold: false,
					invert: false
				}
			: settings;

		const result = renderPreprocessedCanvas(loadedImg, renderSettings, null);
		canvasEl.width = result.canvas.width;
		canvasEl.height = result.canvas.height;
		renderWidth = result.fullWidth;
		renderHeight = result.fullHeight;

		const ctx = canvasEl.getContext('2d');
		if (ctx) {
			ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
			ctx.drawImage(result.canvas, 0, 0);
		}
	});

	function getNormalizedPointer(e: PointerEvent): { x: number; y: number } {
		if (!canvasEl) return { x: 0, y: 0 };
		const rect = canvasEl.getBoundingClientRect();
		const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
		const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
		return { x, y };
	}

	function handlePointerDown(e: PointerEvent) {
		if (!cropMode) return;
		e.preventDefault();
		(e.currentTarget as Element).setPointerCapture(e.pointerId);
		const p = getNormalizedPointer(e);
		dragStart = p;
		dragCurrent = p;
	}

	function handlePointerMove(e: PointerEvent) {
		if (!cropMode || !dragStart) return;
		dragCurrent = getNormalizedPointer(e);
	}

	function handlePointerUp(e: PointerEvent) {
		if (!cropMode || !dragStart || !dragCurrent) return;
		try {
			(e.currentTarget as Element).releasePointerCapture(e.pointerId);
		} catch {
			// Ignore if pointer capture already released
		}

		const x = Math.min(dragStart.x, dragCurrent.x);
		const y = Math.min(dragStart.y, dragCurrent.y);
		const width = Math.abs(dragCurrent.x - dragStart.x);
		const height = Math.abs(dragCurrent.y - dragStart.y);

		dragStart = null;
		dragCurrent = null;

		if (width >= 0.02 && height >= 0.02) {
			onCropChange({ x, y, width, height });
		}
	}

	function boxColors(confidence: number): { fill: string; stroke: string } {
		if (confidence >= 85) {
			return { fill: 'rgba(16, 185, 129, 0.16)', stroke: 'rgba(5, 150, 105, 0.85)' };
		}
		if (confidence >= 60) {
			return { fill: 'rgba(245, 158, 11, 0.22)', stroke: 'rgba(217, 119, 6, 0.9)' };
		}
		return { fill: 'rgba(239, 68, 68, 0.24)', stroke: 'rgba(220, 38, 38, 0.95)' };
	}

	let scaleX = $derived(ocrImageWidth > 0 ? renderWidth / ocrImageWidth : 1);
	let scaleY = $derived(ocrImageHeight > 0 ? renderHeight / ocrImageHeight : 1);
    let wordBoxes = $derived(
		words.map((w, i) => ({
			key: `${i}-${w.bbox.x0}-${w.bbox.y0}`,
			word: w,
			color: boxColors(w.confidence)
		}))
	);

</script>

<div class="relative overflow-hidden rounded-xl border border-slate-200 bg-slate-100 p-2">
	{#if loadError}
		<div class="flex h-64 items-center justify-center text-xs text-red-600">{loadError}</div>
	{:else}
		<div class="relative mx-auto flex max-h-[54vh] items-center justify-center overflow-auto">
			<div class="relative inline-block leading-none">
				<canvas
					bind:this={canvasEl}
					class="block max-h-[52vh] max-w-full rounded-lg bg-white shadow-sm"
				></canvas>

				<!-- Word Confidence Bounding Box Overlay -->
				{#if showBoxes && !showOriginal && words.length > 0 && !boxesStale}
					<svg
						viewBox="0 0 {renderWidth} {renderHeight}"
						class="pointer-events-none absolute inset-0 h-full w-full"
						aria-hidden="true"
					>
						{#each wordBoxes as item (item.key)}
							<rect
								x={item.word.bbox.x0 * scaleX}
								y={item.word.bbox.y0 * scaleY}
								width={Math.max(1, (item.word.bbox.x1 - item.word.bbox.x0) * scaleX)}
								height={Math.max(1, (item.word.bbox.y1 - item.word.bbox.y0) * scaleY)}
								fill={item.color.fill}
								stroke={item.color.stroke}
								stroke-width="1.5"
								class="pointer-events-auto cursor-help"
								role="presentation"
								onpointerenter={() => (hoveredWord = item.word)}
								onpointerleave={() => {
									if (hoveredWord === item.word) hoveredWord = null;
								}}
							/>
						{/each}

					</svg>
				{/if}

				<!-- Interactive Crop / ROI Overlay -->
				{#if activeCrop || cropMode}
					<div
						class="absolute inset-0 {cropMode ? 'cursor-crosshair touch-none' : 'pointer-events-none'}"
						role={cropMode ? 'application' : undefined}
						aria-label={cropMode ? 'Drag to select OCR region' : undefined}
						onpointerdown={handlePointerDown}
						onpointermove={handlePointerMove}
						onpointerup={handlePointerUp}
					>
						{#if activeCrop}
							<svg viewBox="0 0 100 100" preserveAspectRatio="none" class="h-full w-full">
								<defs>
									<mask id="crop-mask">
										<rect x="0" y="0" width="100" height="100" fill="white" />
										<rect
											x={activeCrop.x * 100}
											y={activeCrop.y * 100}
											width={activeCrop.width * 100}
											height={activeCrop.height * 100}
											fill="black"
										/>
									</mask>
								</defs>
								<rect
									x="0"
									y="0"
									width="100"
									height="100"
									fill="rgba(15, 23, 42, 0.45)"
									mask="url(#crop-mask)"
								/>
								<rect
									x={activeCrop.x * 100}
									y={activeCrop.y * 100}
									width={activeCrop.width * 100}
									height={activeCrop.height * 100}
									fill="none"
									stroke="#4f46e5"
									stroke-width="0.6"
									stroke-dasharray="2 1"
									vector-effect="non-scaling-stroke"
								/>
							</svg>
						{/if}
					</div>
				{/if}
			</div>
		</div>
	{/if}

	<!-- Hover tooltip for word confidence -->
	{#if hoveredWord && !cropMode}
		<div
			class="mt-2 flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] shadow-sm"
		>
			<span class="truncate font-mono font-semibold text-slate-900">"{hoveredWord.text}"</span>
			<span
				class="shrink-0 rounded px-1.5 py-0.5 font-mono font-bold {hoveredWord.confidence >= 85
					? 'bg-emerald-50 text-emerald-700'
					: hoveredWord.confidence >= 60
						? 'bg-amber-50 text-amber-800'
						: 'bg-red-50 text-red-700'}"
			>
				{hoveredWord.confidence.toFixed(1)}%
			</span>
		</div>
	{:else if showBoxes && boxesStale && words.length > 0}
		<p class="mt-2 text-center text-[11px] text-amber-700">
			Preprocessing changed — re-run OCR to align word confidence boxes.
		</p>
	{:else if cropMode}
		<p class="mt-2 text-center text-[11px] font-medium text-indigo-700">
			Drag on the image to select a specific region for OCR.
		</p>
	{:else if showOriginal}
		<p class="mt-2 text-center text-[11px] text-slate-500">
			Showing original colors (rotation/scale still applied).
		</p>
	{/if}
</div>
