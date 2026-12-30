<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import { beforeNavigate, goto } from '$app/navigation';
	import { page } from '$app/state';
	import CameraModal from '../lib/components/CameraModal.svelte';
	import ImageCanvasEditor from '../lib/components/ImageCanvasEditor.svelte';
	import {
		DEFAULT_PREPROCESS,
		LANGUAGE_OPTIONS,
		makeItemId,
		PREPROCESS_PRESETS,
		PSM_OPTIONS,
		type FilterPreset,
		type NormalizedRect,
		type OcrQueueItem,
		type PreprocessSettings,
		type SourceType,
		type WhitelistMode
	} from '../lib/types/ocr';
	import {
		computeOtsuThreshold,
		generateSampleReceiptBlob,
		getImageDimensions,
		getSettingsSignature,
		loadImageElement,
		renderPreprocessedCanvas
	} from '../lib/utils/imagePreprocess';
	import { recognizeCanvas, terminateOcrWorker } from '../lib/utils/ocrEngine';
	import { getPdfPageCount, parsePageRange, renderPdfPages } from '../lib/utils/pdfRenderer';
	import {
		buildBatchJson,
		buildBatchMarkdown,
		buildBatchPlainText,
		cleanupHyphenation,
		computeTextStats,
		countFindMatches,
		downloadBlob,
		downloadText,
		extractEntities,
		findAndReplaceText,
		fixCommonOcrGlitches,
		mergeWrappedLines,
		stripExtension,
		toArrayBuffer,
		trimAndNormalizeWhitespace
	} from '../lib/utils/textCleanup';

	type ControlTab = 'enhance' | 'engine';
	type ResultTab = 'editor' | 'cleanup' | 'entities';
	type ExportScope = 'current' | 'batch';
	type RotationDeg = 0 | 90 | 180 | 270;

	const MAX_HISTORY = 40;
	const DIGITS_WHITELIST = '0123456789.,+-:/()%$Rp ';
	const SCALE_OPTIONS: (1 | 1.5 | 2)[] = [1, 1.5, 2];
	const PRESET_CARDS: { key: FilterPreset; label: string; hint: string }[] = [
		{ key: 'original', label: 'Original', hint: 'As captured' },
		{ key: 'document', label: 'Document', hint: 'Crisp B/W text' },
		{ key: 'receipt', label: 'Receipt', hint: 'High contrast' },
		{ key: 'invert', label: 'Dark Mode', hint: 'Light text on dark' }
	];
	const FORMAT_CHIPS = ['PNG', 'JPG', 'WebP', 'BMP', 'TIFF', 'PDF'];

	let fileInputEl: HTMLInputElement | undefined = $state();
	let controlsSectionEl: HTMLElement | undefined = $state();

	// Queue & selection state
	let items = $state<OcrQueueItem[]>([]);
	let activeId = $state<string | null>(null);
	let isDragging = $state(false);
	let dragDepth = 0;
	let isBusy = $state(false);
	let stopRequested = $state(false);
	let pdfStatusMessage = $state<string | null>(null);

	// Preprocessing & OCR engine settings
	let settings = $state<PreprocessSettings>({ ...DEFAULT_PREPROCESS });
	let selectedLangs = $state<string[]>(['ind', 'eng']);
	let psm = $state('3');
	let whitelistMode = $state<WhitelistMode>('all');
	let customWhitelist = $state('');
	let preserveSpaces = $state(false);
	let generatePdf = $state(true);

	// Viewer / UI toggles
	let controlTab = $state<ControlTab>('enhance');
	let resultTab = $state<ResultTab>('editor');
	let exportScope = $state<ExportScope>('current');
	let showAdvancedControls = $state(false);
	let showMoreFormats = $state(false);
	let showBoxes = $state(true);
	let showOriginal = $state(false);
	let cropMode = $state(false);
	let manualEditId = $state<string | null>(null);
	let statusMessage = $state<string | null>(null);
	let errorMessage = $state<string | null>(null);
	let copiedKey = $state<string | null>(null);

	// Find & Replace inside text output
	let findQuery = $state('');
	let replaceQuery = $state('');
	let findCaseSensitive = $state(false);
	let findUseRegex = $state(false);

	// Modals
	let showCameraModal = $state(false);
	let pendingPdf = $state<{ file: File; pageCount: number } | null>(null);
	let pdfPageRangeInput = $state('');
	let showLeaveModal = $state(false);
	let pendingTarget = $state<URL | null>(null);
	let bypassLeaveGuard = false;

	let textEditSnapshot: string | null = null;
	let toastTimer: ReturnType<typeof setTimeout> | null = null;
	let copiedTimer: ReturnType<typeof setTimeout> | null = null;

	let activeIndex = $derived(items.findIndex((i) => i.id === activeId));
	let activeItem = $derived(activeIndex >= 0 ? items[activeIndex] : null);
	let pendingCount = $derived(items.filter((i) => i.status === 'pending').length);
	let doneCount = $derived(items.filter((i) => i.status === 'done').length);

	let activeWhitelist = $derived(
		whitelistMode === 'digits'
			? DIGITS_WHITELIST
			: whitelistMode === 'custom'
				? customWhitelist
				: ''
	);

	let activeSignature = $derived(
		activeItem ? getSettingsSignature(settings, activeItem.crop) : ''
	);
	let boxesStale = $derived(
		Boolean(
			activeItem &&
				activeItem.status === 'done' &&
				activeItem.settingsKey &&
				activeItem.settingsKey !== activeSignature
		)
	);

	let settingsModified = $derived(
		settings.preset !== DEFAULT_PREPROCESS.preset ||
			settings.grayscale !== DEFAULT_PREPROCESS.grayscale ||
			settings.contrast !== DEFAULT_PREPROCESS.contrast ||
			settings.brightness !== DEFAULT_PREPROCESS.brightness ||
			settings.useThreshold !== DEFAULT_PREPROCESS.useThreshold ||
			settings.threshold !== DEFAULT_PREPROCESS.threshold ||
			settings.invert !== DEFAULT_PREPROCESS.invert ||
			settings.rotationDeg !== DEFAULT_PREPROCESS.rotationDeg ||
			settings.fineAngleDeg !== DEFAULT_PREPROCESS.fineAngleDeg ||
			settings.flipH !== DEFAULT_PREPROCESS.flipH ||
			settings.scale !== DEFAULT_PREPROCESS.scale
	);

	let activePresetLabel = $derived(
		PRESET_CARDS.find((card) => card.key === settings.preset)?.label ?? 'Custom'
	);

	let activeTextStats = $derived(computeTextStats(activeItem?.text ?? ''));
	let activeEntities = $derived(extractEntities(activeItem?.text ?? ''));
	let entityGroups = $derived(
		[
			{ key: 'emails', label: 'Emails', values: activeEntities.emails },
			{ key: 'urls', label: 'URLs', values: activeEntities.urls },
			{ key: 'phones', label: 'Phone Numbers', values: activeEntities.phones },
			{ key: 'dates', label: 'Dates', values: activeEntities.dates },
			{ key: 'currencies', label: 'Currency & Amounts', values: activeEntities.currencies }
		].filter((group) => group.values.length > 0)
	);
	let totalExtractedCount = $derived(
		entityGroups.reduce((sum, group) => sum + group.values.length, 0)
	);

	let findPreview = $derived(
		countFindMatches(activeItem?.text ?? '', {
			find: findQuery,
			caseSensitive: findCaseSensitive,
			useRegex: findUseRegex
		})
	);

	let avgConfidence = $derived.by(() => {
		const vals = items
			.filter((i) => i.status === 'done' && i.confidence !== null)
			.map((i) => i.confidence as number);
		if (vals.length === 0) return null;
		return vals.reduce((a, b) => a + b, 0) / vals.length;
	});

	let activePsmLabel = $derived(PSM_OPTIONS.find((opt) => opt.value === psm)?.label ?? 'Auto');
	let effectiveExportScope = $derived<ExportScope>(
		exportScope === 'batch' && doneCount > 1 ? 'batch' : 'current'
	);
	let hasData = $derived(items.length > 0);

	let languageItems = $derived(
		LANGUAGE_OPTIONS.map((lang) => ({
			...lang,
			active: selectedLangs.includes(lang.code)
		}))
	);

	let pdfExportDisabledReason = $derived.by(() => {
		if (effectiveExportScope === 'batch') {
			return 'Switch to "This file" to download a Searchable PDF.';
		}
		if (!activeItem || activeItem.status !== 'done') {
			return 'Run OCR first to generate a Searchable PDF.';
		}
		if (!activeItem.pdfBytes) {
			return generatePdf
				? 'Re-run OCR to generate a Searchable PDF.'
				: 'Turn on "Build Searchable PDF" in Language & Scan, then re-run OCR.';
		}
		return null;
	});

	function showToast(message: string) {
		statusMessage = message;
		if (toastTimer) clearTimeout(toastTimer);
		toastTimer = setTimeout(() => {
			statusMessage = null;
			toastTimer = null;
		}, 3500);
	}

	function dismissToast() {
		statusMessage = null;
		if (toastTimer) {
			clearTimeout(toastTimer);
			toastTimer = null;
		}
	}

	function markCopied(key: string) {
		copiedKey = key;
		if (copiedTimer) clearTimeout(copiedTimer);
		copiedTimer = setTimeout(() => {
			copiedKey = null;
			copiedTimer = null;
		}, 1800);
	}

	function applyCleanup(fn: (text: string) => string, message: string) {
		if (!activeItem) return;
		commitTextChange(fn(activeItem.text), message);
	}

	function restoreRawText() {
		if (!activeItem?.rawText) return;
		commitTextChange(activeItem.rawText, 'Restored original OCR text.');
	}

	function handleCopyOutput(sourceKey = 'main') {
		if (effectiveExportScope === 'batch') {
			void copyText(buildBatchPlainText(items), 'all extracted text', sourceKey);
		} else if (activeItem) {
			void copyText(activeItem.text, 'text', sourceKey);
		}
	}

	function stepQueue(delta: -1 | 1) {
		if (items.length < 2 || activeIndex === -1) return;
		const nextIndex = activeIndex + delta;
		if (nextIndex >= 0 && nextIndex < items.length) {
			activeId = items[nextIndex].id;
		}
	}

	async function openControlsTab(tab: ControlTab) {
		controlTab = tab;
		showAdvancedControls = true;
		await tick();
		controlsSectionEl?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
	}

	function confidenceLabel(conf: number): string {
		if (conf >= 85) return 'High';
		if (conf >= 60) return 'Medium';
		return 'Low';
	}

	function confidenceBadgeClass(conf: number | null): string {
		if (conf === null) return 'bg-slate-100 text-slate-600 ring-slate-200';
		if (conf >= 85) return 'bg-emerald-50 text-emerald-700 ring-emerald-600/20';
		if (conf >= 60) return 'bg-amber-50 text-amber-800 ring-amber-600/20';
		return 'bg-red-50 text-red-700 ring-red-600/20';
	}

	function sourceLabel(source: SourceType): string {
		switch (source) {
			case 'pdf':
				return 'PDF';
			case 'camera':
				return 'Camera';
			case 'paste':
				return 'Pasted';
			case 'sample':
				return 'Sample';
			default:
				return 'Image';
		}
	}

	onMount(() => {
		showAdvancedControls = window.matchMedia('(min-width: 1024px)').matches;
	});

	onDestroy(() => {
		if (toastTimer) clearTimeout(toastTimer);
		if (copiedTimer) clearTimeout(copiedTimer);
		for (const item of items) URL.revokeObjectURL(item.originalUrl);
		void terminateOcrWorker();
	});

	beforeNavigate(({ to, willUnload, cancel }) => {
		if (bypassLeaveGuard || !hasData) return;
		if (willUnload) {
			cancel();
			return;
		}
		if (to && to.url.pathname !== page.url.pathname) {
			cancel();
			pendingTarget = to.url;
			showLeaveModal = true;
		}
	});

	function createQueueItem(params: {
		name: string;
		blob: Blob;
		sourceType: SourceType;
		width: number;
		height: number;
		pageNumber?: number;
		pageCount?: number;
	}): OcrQueueItem {
		return {
			id: makeItemId(),
			name: params.name,
			sourceType: params.sourceType,
			originalUrl: URL.createObjectURL(params.blob),
			blob: params.blob,
			width: params.width,
			height: params.height,
			pageNumber: params.pageNumber,
			pageCount: params.pageCount,
			status: 'pending',
			progress: 0,
			progressLabel: 'Ready',
			text: '',
			rawText: '',
			confidence: null,
			words: [],
			tsv: '',
			hocr: '',
			pdfBytes: null,
			ocrImageWidth: 0,
			ocrImageHeight: 0,
			crop: null,
			undoStack: [],
			redoStack: []
		};
	}

	async function addImageBlob(blob: Blob, name: string, sourceType: SourceType) {
		const tempUrl = URL.createObjectURL(blob);
		try {
			const dims = await getImageDimensions(tempUrl);
			URL.revokeObjectURL(tempUrl);
			const item = createQueueItem({
				name,
				blob,
				sourceType,
				width: dims.width,
				height: dims.height
			});
			items = [...items, item];
			if (!activeId) activeId = item.id;
			errorMessage = null;
			return item;
		} catch {
			URL.revokeObjectURL(tempUrl);
			errorMessage = `Could not decode image: ${name}`;
			return null;
		}
	}

	async function importPdfFile(file: File, selectedPages?: number[]) {
		pdfStatusMessage = `Rendering PDF pages from ${file.name}...`;
		errorMessage = null;
		try {
			const rendered = await renderPdfPages(file, {
				pages: selectedPages,
				scale: 2,
				onProgress: (curr, total) => {
					pdfStatusMessage = `Rendering PDF page ${curr} of ${total}...`;
				}
			});
			if (rendered.length === 0) {
				errorMessage = 'No matching pages found in PDF range.';
				return;
			}
			const base = stripExtension(file.name);
			const newItems = rendered.map((p) =>
				createQueueItem({
					name:
						rendered.length === 1 && p.pageCount === 1
							? file.name
							: `${base}-p${p.pageNumber}.png`,
					blob: p.blob,
					sourceType: 'pdf',
					width: p.width,
					height: p.height,
					pageNumber: p.pageNumber,
					pageCount: p.pageCount
				})
			);
			items = [...items, ...newItems];
			if (!activeId) activeId = newItems[0].id;
			showToast(`Added ${newItems.length} PDF page(s) from ${file.name}.`);
		} catch (err) {
			errorMessage =
				err instanceof Error ? `PDF error: ${err.message}` : 'Failed to render PDF document.';
		} finally {
			pdfStatusMessage = null;
		}
	}

	async function handleFiles(fileList: FileList | null) {
		if (!fileList || fileList.length === 0) return;
		errorMessage = null;

		let addedImages = 0;
		for (const file of Array.from(fileList)) {
			const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
			if (isPdf) {
				try {
					const pageCount = await getPdfPageCount(file);
					if (pageCount > 1) {
						pendingPdf = { file, pageCount };
						pdfPageRangeInput = `1-${Math.min(pageCount, 10)}`;
					} else {
						await importPdfFile(file, [1]);
					}
				} catch (err) {
					errorMessage =
						err instanceof Error ? `Unable to open PDF: ${err.message}` : 'Invalid PDF file.';
				}
				continue;
			}

			if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif|tiff?)$/i.test(file.name)) {
				const added = await addImageBlob(file, file.name, 'image');
				if (added) addedImages++;
			} else {
				errorMessage = `Unsupported file format: ${file.name}`;
			}
		}

		if (addedImages > 0) {
			showToast(`Added ${addedImages} image(s) to the queue.`);
		}
	}

	async function handleConfirmPdfRange() {
		if (!pendingPdf) return;
		const { file, pageCount } = pendingPdf;
		const pages = parsePageRange(pdfPageRangeInput, pageCount);
		if (pages.length === 0) {
			errorMessage = `Enter a valid page range between 1 and ${pageCount} (e.g. 1-3, 5).`;
			return;
		}
		pendingPdf = null;
		await importPdfFile(file, pages);
	}

	async function handleLoadSample() {
		try {
			const blob = await generateSampleReceiptBlob();
			const added = await addImageBlob(blob, 'sample-receipt-id-en.png', 'sample');
			if (added) {
				activeId = added.id;
				showToast('Sample receipt loaded — click "Run OCR" to extract text.');
			}
		} catch (err) {
			errorMessage = err instanceof Error ? err.message : 'Failed to create sample image.';
		}
	}

	async function handleCameraCapture(blob: Blob) {
		showCameraModal = false;
		const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
		const added = await addImageBlob(blob, `camera-${stamp}.png`, 'camera');
		if (added) {
			activeId = added.id;
			showToast('Captured photo from camera.');
		}
	}

	async function handleWindowPaste(e: ClipboardEvent) {
		const clipItems = e.clipboardData?.items;
		if (!clipItems) return;

		for (const item of Array.from(clipItems)) {
			if (item.type.startsWith('image/')) {
				const file = item.getAsFile();
				if (file) {
					e.preventDefault();
					const stamp = new Date().toTimeString().slice(0, 8).replace(/:/g, '');
					const added = await addImageBlob(file, `clipboard-${stamp}.png`, 'paste');
					if (added) {
						activeId = added.id;
						showToast('Pasted image from clipboard.');
					}
					return;
				}
			}
		}
	}

	function hasFilesInDrag(e: DragEvent): boolean {
		return Boolean(e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes('Files'));
	}

	function handleWindowDragEnter(e: DragEvent) {
		if (!hasFilesInDrag(e)) return;
		e.preventDefault();
		dragDepth++;
		isDragging = true;
	}

	function handleWindowDragOver(e: DragEvent) {
		if (!hasFilesInDrag(e)) return;
		e.preventDefault();
	}

	function handleWindowDragLeave(e: DragEvent) {
		if (!hasFilesInDrag(e)) return;
		dragDepth = Math.max(0, dragDepth - 1);
		if (dragDepth === 0) isDragging = false;
	}

	function handleWindowDrop(e: DragEvent) {
		if (!hasFilesInDrag(e)) return;
		e.preventDefault();
		dragDepth = 0;
		isDragging = false;
		void handleFiles(e.dataTransfer?.files ?? null);
	}

	function handleWindowKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') {
			if (showLeaveModal) {
				cancelLeave();
			} else if (pendingPdf) {
				pendingPdf = null;
			} else if (showCameraModal) {
				showCameraModal = false;
			} else if (cropMode) {
				cropMode = false;
			} else if (showMoreFormats) {
				showMoreFormats = false;
			}
			return;
		}

		if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && activeItem && !isBusy) {
			if (!showLeaveModal && !pendingPdf && !showCameraModal) {
				e.preventDefault();
				void handleRunActive();
			}
		}
	}

	function patchItem(id: string, patch: Partial<OcrQueueItem>) {
		items = items.map((item) => (item.id === id ? { ...item, ...patch } : item));
	}

	function removeItem(id: string) {
		const target = items.find((i) => i.id === id);
		if (!target) return;
		URL.revokeObjectURL(target.originalUrl);
		const next = items.filter((i) => i.id !== id);
		items = next;
		if (activeId === id) {
			activeId = next[0]?.id ?? null;
		}
	}

	function clearWorkspace() {
		if (isBusy) stopRequested = true;
		for (const item of items) URL.revokeObjectURL(item.originalUrl);
		items = [];
		activeId = null;
		cropMode = false;
		showOriginal = false;
		showAdvancedControls = window.matchMedia('(min-width: 1024px)').matches;
		showMoreFormats = false;
		controlTab = 'enhance';
		resultTab = 'editor';
		manualEditId = null;
		findQuery = '';
		replaceQuery = '';
		dismissToast();
		errorMessage = null;
		void terminateOcrWorker();
	}

	function applyPreset(preset: FilterPreset) {
		settings = {
			...settings,
			preset,
			...PREPROCESS_PRESETS[preset]
		};
	}

	function rotateBy(delta: 90 | -90 | 180) {
		const raw = (((settings.rotationDeg + delta) % 360) + 360) % 360;
		const next: RotationDeg = raw === 90 ? 90 : raw === 180 ? 180 : raw === 270 ? 270 : 0;
		settings = { ...settings, rotationDeg: next };
	}

	async function handleAutoOtsu() {
		if (!activeItem) return;
		try {
			const img = await loadImageElement(activeItem.originalUrl);
			const rendered = renderPreprocessedCanvas(img, settings, null, true);
			const ctx = rendered.canvas.getContext('2d', { willReadFrequently: true });
			if (!ctx) return;
			const data = ctx.getImageData(0, 0, rendered.canvas.width, rendered.canvas.height);
			const optimal = computeOtsuThreshold(data);
			settings = { ...settings, grayscale: true, useThreshold: true, threshold: optimal };
			showToast(`Applied auto B/W threshold (${optimal}).`);
		} catch {
			errorMessage = 'Could not analyze image luminance.';
		}
	}

	function toggleLanguage(code: string) {
		if (selectedLangs.includes(code)) {
			if (selectedLangs.length === 1) return;
			selectedLangs = selectedLangs.filter((l) => l !== code);
		} else {
			selectedLangs = [...selectedLangs, code];
		}
	}

	function updateActiveCrop(crop: NormalizedRect | null) {
		if (!activeItem) return;
		patchItem(activeItem.id, { crop });
		if (crop) {
			cropMode = false;
			showToast('Selected OCR region. Click "Run OCR" to scan it.');
		}
	}

	async function runSingleItem(item: OcrQueueItem): Promise<boolean> {
		const img = await loadImageElement(item.originalUrl);
		const rendered = renderPreprocessedCanvas(img, settings, item.crop);
		const signature = getSettingsSignature(settings, item.crop);

		patchItem(item.id, {
			status: 'processing',
			progress: 0,
			progressLabel: 'Starting...',
			error: undefined
		});

		try {
			const result = await recognizeCanvas({
				canvas: rendered.canvas,
				langs: selectedLangs,
				psm,
				whitelist: activeWhitelist,
				preserveSpaces,
				generatePdf,
				pdfTitle: stripExtension(item.name),
				offsetX: rendered.offsetX,
				offsetY: rendered.offsetY,
				onProgress: (progress, label) => {
					patchItem(item.id, { progress, progressLabel: label });
				}
			});

			patchItem(item.id, {
				status: 'done',
				progress: 1,
				progressLabel: 'Complete',
				text: result.text.trim(),
				rawText: result.text.trim(),
				confidence: result.confidence,
				words: result.words,
				tsv: result.tsv,
				hocr: result.hocr,
				pdfBytes: result.pdfBytes,
				ocrImageWidth: rendered.fullWidth,
				ocrImageHeight: rendered.fullHeight,
				durationMs: result.durationMs,
				settingsKey: signature,
				undoStack: [],
				redoStack: []
			});
			resultTab = 'editor';
			return true;
		} catch (err) {
			patchItem(item.id, {
				status: 'error',
				progress: 0,
				progressLabel: 'Failed',
				error: err instanceof Error ? err.message : 'OCR failed.'
			});
			return false;
		} finally {
			rendered.canvas.width = 0;
			rendered.canvas.height = 0;
		}
	}

	async function handleRunActive() {
		if (!activeItem || isBusy) return;
		isBusy = true;
		stopRequested = false;
		errorMessage = null;
		const target = activeItem;
		try {
			const ok = await runSingleItem(target);
			if (ok) {
				const updated = items.find((i) => i.id === target.id);
				const secs = ((updated?.durationMs ?? 0) / 1000).toFixed(2);
				showToast(
					`Done scanning ${target.name} — ${(updated?.confidence ?? 0).toFixed(1)}% conf (${secs}s).`
				);
			}
		} finally {
			isBusy = false;
		}
	}

	async function handleRunBatch() {
		const targets = items.filter((i) => i.status === 'pending');
		if (targets.length === 0 || isBusy) return;
		isBusy = true;
		stopRequested = false;
		errorMessage = null;
		let succeeded = 0;

		try {
			for (const item of targets) {
				if (stopRequested) break;
				activeId = item.id;
				const ok = await runSingleItem(item);
				if (ok) succeeded++;
			}
			showToast(
				stopRequested
					? `Stopped batch after completing ${succeeded} item(s).`
					: `Completed batch OCR for ${succeeded} of ${targets.length} item(s).`
			);
		} finally {
			isBusy = false;
			stopRequested = false;
		}
	}

	function handleStopBatch() {
		stopRequested = true;
		showToast('Stopping after the current page finishes...');
	}

	// Text editing & undo/redo
	function commitTextChange(nextText: string, message?: string) {
		if (!activeItem || activeItem.text === nextText) return;
		const prevStack =
			activeItem.undoStack.length >= MAX_HISTORY
				? activeItem.undoStack.slice(1)
				: activeItem.undoStack;
		patchItem(activeItem.id, {
			undoStack: [...prevStack, activeItem.text],
			redoStack: [],
			text: nextText
		});
		if (message) showToast(message);
	}

	function handleTextFocus() {
		textEditSnapshot = activeItem?.text ?? null;
	}

	function handleTextBlur(value: string) {
		if (!activeItem) return;
		const before = textEditSnapshot;
		textEditSnapshot = null;
		if (before !== null && before !== value) {
			const prevStack =
				activeItem.undoStack.length >= MAX_HISTORY
					? activeItem.undoStack.slice(1)
					: activeItem.undoStack;
			patchItem(activeItem.id, {
				undoStack: [...prevStack, before],
				redoStack: [],
				text: value
			});
		}
	}

	function undoText() {
		if (!activeItem || activeItem.undoStack.length === 0) return;
		const prev = activeItem.undoStack[activeItem.undoStack.length - 1];
		patchItem(activeItem.id, {
			undoStack: activeItem.undoStack.slice(0, -1),
			redoStack: [...activeItem.redoStack, activeItem.text],
			text: prev
		});
	}

	function redoText() {
		if (!activeItem || activeItem.redoStack.length === 0) return;
		const next = activeItem.redoStack[activeItem.redoStack.length - 1];
		patchItem(activeItem.id, {
			redoStack: activeItem.redoStack.slice(0, -1),
			undoStack: [...activeItem.undoStack, activeItem.text],
			text: next
		});
	}

	function applyReplaceAll() {
		if (!activeItem) return;
		const res = findAndReplaceText(activeItem.text, {
			find: findQuery,
			replace: replaceQuery,
			caseSensitive: findCaseSensitive,
			useRegex: findUseRegex
		});
		if (res.error) {
			errorMessage = `Regex error: ${res.error}`;
			return;
		}
		if (res.count === 0) {
			showToast('No matches found.');
			return;
		}
		commitTextChange(res.text, `Replaced ${res.count} match(es).`);
	}

	async function copyText(content: string, label: string, key?: string) {
		if (!content) return;
		try {
			await navigator.clipboard.writeText(content);
			if (key) markCopied(key);
			showToast(`Copied ${label} to clipboard.`);
		} catch {
			errorMessage = 'Clipboard permission denied by browser.';
		}
	}

	function exportFormat(format: 'txt' | 'md' | 'json' | 'tsv' | 'hocr' | 'pdf') {
		const isBatch = effectiveExportScope === 'batch';
		const base = isBatch ? 'ocr-batch-export' : stripExtension(activeItem?.name || 'ocr-result');

		if (format === 'txt') {
			const content = isBatch ? buildBatchPlainText(items) : (activeItem?.text ?? '');
			downloadText(content, `${base}.txt`, 'text/plain;charset=utf-8');
			showToast(`Downloaded ${base}.txt`);
		} else if (format === 'md') {
			const content = isBatch
				? buildBatchMarkdown(items)
				: `# ${activeItem?.name ?? 'OCR Result'}\n\n${activeItem?.text ?? ''}`;
			downloadText(content, `${base}.md`, 'text/markdown;charset=utf-8');
			showToast(`Downloaded ${base}.md`);
		} else if (format === 'json') {
			const content = isBatch
				? buildBatchJson(items)
				: activeItem
					? buildBatchJson([activeItem])
					: '[]';
			downloadText(content, `${base}.json`, 'application/json;charset=utf-8');
			showToast(`Downloaded ${base}.json`);
		} else if (format === 'tsv' && activeItem?.tsv) {
			downloadText(activeItem.tsv, `${base}.tsv`, 'text/tab-separated-values;charset=utf-8');
			showToast(`Downloaded ${base}.tsv`);
		} else if (format === 'hocr' && activeItem?.hocr) {
			downloadText(activeItem.hocr, `${base}.hocr`, 'text/html;charset=utf-8');
			showToast(`Downloaded ${base}.hocr`);
		} else if (format === 'pdf' && activeItem?.pdfBytes) {
			downloadBlob(
				new Blob([toArrayBuffer(activeItem.pdfBytes)], { type: 'application/pdf' }),
				`${base}-searchable.pdf`
			);
			showToast(`Downloaded ${base}-searchable.pdf`);
		}
	}

	function setQuickPdfRange(preset: 'all' | 5 | 10) {
		if (!pendingPdf) return;
		if (preset === 'all') {
			pdfPageRangeInput = `1-${pendingPdf.pageCount}`;
		} else {
			pdfPageRangeInput = `1-${Math.min(pendingPdf.pageCount, preset)}`;
		}
	}

	function cancelLeave() {
		showLeaveModal = false;
		pendingTarget = null;
	}

	async function confirmLeave() {
		const target = pendingTarget;
		showLeaveModal = false;
		pendingTarget = null;
		if (!target) return;

		bypassLeaveGuard = true;
		try {
			// eslint-disable-next-line svelte/no-navigation-without-resolve
			await goto(target);
		} finally {
			bypassLeaveGuard = false;
		}
	}
</script>

<svelte:window
	onpaste={(e: ClipboardEvent) => void handleWindowPaste(e)}
	onkeydown={handleWindowKeydown}
	ondragenter={handleWindowDragEnter}
	ondragover={handleWindowDragOver}
	ondragleave={handleWindowDragLeave}
	ondrop={handleWindowDrop}
/>

<input
	bind:this={fileInputEl}
	type="file"
	multiple
	accept="image/*,application/pdf,.pdf,.tif,.tiff,.bmp"
	class="hidden"
	onchange={(e) => {
		void handleFiles(e.currentTarget.files);
		e.currentTarget.value = '';
	}}
/>

<!-- Full-window drop overlay when workspace already has items -->
{#if isDragging && items.length > 0}
	<div
		class="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-indigo-950/30 p-6 backdrop-blur-[2px]"
	>
		<div
			class="flex flex-col items-center rounded-3xl border-2 border-dashed border-indigo-400 bg-white/95 px-12 py-10 text-center shadow-2xl"
		>
			<div
				class="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-100 text-indigo-600"
			>
				<svg
					xmlns="http://www.w3.org/2000/svg"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
					class="h-6 w-6"
					aria-hidden="true"
				>
					<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
					<polyline points="17 8 12 3 7 8" />
					<line x1="12" x2="12" y1="3" y2="15" />
				</svg>
			</div>
			<p class="text-base font-bold text-slate-900">Drop to add files to OCR queue</p>
			<p class="mt-1 text-xs text-slate-500">Supports images &amp; multi-page PDF documents</p>
		</div>
	</div>
{/if}

<div
	class="mx-auto w-full max-w-7xl px-4 sm:px-6 {items.length === 0 ? 'py-6 sm:py-10' : 'py-3 sm:py-4'}"
>
	<!-- Header (only in idle state) -->
	{#if items.length === 0}
		<header class="mb-8 text-center">
			<h1 class="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
				Local OCR
				<span class="font-normal text-slate-400">·</span>
				<span class="text-indigo-600">Image to Text</span>
			</h1>
			<p class="mx-auto mt-2.5 max-w-xl text-sm leading-relaxed text-balance text-slate-600">
				Turn screenshots, receipts, photos, and scanned PDFs into clean editable text right in
				your browser. Everything runs locally — your files never leave your device.
			</p>
		</header>
	{/if}

	<!-- Inline Error Banner -->
	{#if errorMessage}
		<div
			role="alert"
			class="mb-3 flex items-start justify-between gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800 shadow-xs sm:text-sm"
		>
			<div class="flex items-start gap-2.5">
				<svg
					xmlns="http://www.w3.org/2000/svg"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
					stroke-linecap="round"
					stroke-linejoin="round"
					class="mt-0.5 h-4 w-4 shrink-0 text-red-600"
					aria-hidden="true"
				>
					<circle cx="12" cy="12" r="10" />
					<line x1="12" x2="12" y1="8" y2="12" />
					<line x1="12" x2="12.01" y1="16" y2="16" />
				</svg>
				<span>{errorMessage}</span>
			</div>
			<button
				type="button"
				onclick={() => (errorMessage = null)}
				class="shrink-0 cursor-pointer text-xs font-semibold text-red-600 hover:text-red-900"
			>
				Dismiss
			</button>
		</div>
	{/if}

	<!-- PDF Import Progress Banner -->
	{#if pdfStatusMessage}
		<div
			class="mb-3 flex items-center gap-2.5 rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-xs font-medium text-indigo-800 sm:text-sm"
		>
			<span class="h-2.5 w-2.5 animate-pulse rounded-full bg-indigo-600" aria-hidden="true"></span>
			<span>{pdfStatusMessage}</span>
		</div>
	{/if}

	{#if items.length === 0}
		<!-- Friendly Empty State Hero -->
		<section
			aria-label="Upload area"
			class="mx-auto max-w-3xl rounded-3xl border-2 border-dashed px-6 py-12 text-center shadow-xs transition sm:px-10 sm:py-14 {isDragging
				? 'border-indigo-500 bg-indigo-50/80 ring-4 ring-indigo-500/10'
				: 'border-slate-300 bg-white'}"
		>
			<div
				class="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600 ring-1 ring-inset ring-indigo-600/15"
			>
				<svg
					xmlns="http://www.w3.org/2000/svg"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="1.8"
					stroke-linecap="round"
					stroke-linejoin="round"
					class="h-8 w-8"
					aria-hidden="true"
				>
					<path d="M3 7V5a2 2 0 0 1 2-2h2" />
					<path d="M17 3h2a2 2 0 0 1 2 2v2" />
					<path d="M21 17v2a2 2 0 0 1-2 2h-2" />
					<path d="M7 21H5a2 2 0 0 1-2-2v-2" />
					<path d="M7 8h10M7 12h10M7 16h6" />
				</svg>
			</div>

			<h2 class="text-lg font-bold text-slate-900">
				{isDragging ? 'Release to add your files' : 'Drop images or PDF files here'}
			</h2>
			<p class="mt-1.5 text-sm text-slate-500">
				or press
				<kbd
					class="rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700"
				>
					Ctrl+V
				</kbd>
				to paste a screenshot directly
			</p>

			<div class="mt-6 flex flex-wrap items-center justify-center gap-2.5">
				<button
					type="button"
					onclick={() => fileInputEl?.click()}
					class="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 focus-visible:outline-none"
				>
					<svg
						xmlns="http://www.w3.org/2000/svg"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
						class="h-4 w-4"
						aria-hidden="true"
					>
						<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
						<polyline points="17 8 12 3 7 8" />
						<line x1="12" x2="12" y1="3" y2="15" />
					</svg>
					<span>Choose Files</span>
				</button>

				<button
					type="button"
					onclick={() => (showCameraModal = true)}
					class="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50"
				>
					<svg
						xmlns="http://www.w3.org/2000/svg"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
						class="h-4 w-4 text-slate-500"
						aria-hidden="true"
					>
						<path
							d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"
						/>
						<circle cx="12" cy="13" r="3" />
					</svg>
					<span>Use Camera</span>
				</button>

				<button
					type="button"
					onclick={() => void handleLoadSample()}
					class="cursor-pointer rounded-xl border border-indigo-200 bg-indigo-50 px-4 py-2.5 text-sm font-semibold text-indigo-700 transition hover:bg-indigo-100"
				>
					Try Sample Receipt
				</button>
			</div>

			<div class="mt-6 flex flex-wrap items-center justify-center gap-1.5">
				{#each FORMAT_CHIPS as fmt (fmt)}
					<span class="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">
						{fmt}
					</span>
				{/each}
			</div>
		</section>

		<!-- Quick 3-Step Workflow Guide -->
		<div class="mx-auto mt-8 grid max-w-4xl grid-cols-1 gap-3 sm:grid-cols-3">
			<div class="flex items-start gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
				<span
					class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-indigo-50 text-xs font-bold text-indigo-700"
				>
					1
				</span>
				<div>
					<p class="text-xs font-bold text-slate-900">Add Images or PDFs</p>
					<p class="mt-0.5 text-[11px] leading-relaxed text-slate-500">
						Drop multiple files, paste a screenshot, or snap directly from your camera.
					</p>
				</div>
			</div>
			<div class="flex items-start gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
				<span
					class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-indigo-50 text-xs font-bold text-indigo-700"
				>
					2
				</span>
				<div>
					<p class="text-xs font-bold text-slate-900">Enhance &amp; Scan</p>
					<p class="mt-0.5 text-[11px] leading-relaxed text-slate-500">
						Optionally crop a region, apply Document/Receipt contrast, and pick your languages.
					</p>
				</div>
			</div>
			<div class="flex items-start gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
				<span
					class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-indigo-50 text-xs font-bold text-indigo-700"
				>
					3
				</span>
				<div>
					<p class="text-xs font-bold text-slate-900">Clean, Copy &amp; Export</p>
					<p class="mt-0.5 text-[11px] leading-relaxed text-slate-500">
						Fix broken lines, grab emails/prices automatically, or export TXT, MD, JSON &amp; PDF.
					</p>
				</div>
			</div>
		</div>
	{:else}
		<div class="space-y-3">
			<!-- Sticky Compact Top Action Bar -->
			<div
				class="sticky top-2 z-30 flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-slate-200 bg-white/95 px-3.5 py-2.5 shadow-xs backdrop-blur-sm"
			>
				<div class="flex min-w-0 flex-wrap items-center gap-2">
					{#if activeItem}
						<span
							class="shrink-0 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 ring-1 ring-inset ring-indigo-600/20"
						>
							{sourceLabel(activeItem.sourceType)}
						</span>
						<p
							class="max-w-45 truncate text-sm font-bold text-slate-900 sm:max-w-xs"
							title={activeItem.name}
						>
							{activeItem.name}
						</p>
						<span class="hidden text-xs text-slate-400 tabular-nums md:inline">
							{activeItem.width}×{activeItem.height}
						</span>
					{/if}

					<button
						type="button"
						onclick={() => void openControlsTab('engine')}
						title="Click to change OCR language & scan layout"
						class="inline-flex cursor-pointer items-center gap-1 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700"
					>
						<span>{selectedLangs.join(' + ').toUpperCase()}</span>
						<span aria-hidden="true" class="text-[10px] text-slate-400">▾</span>
					</button>

					{#if items.length > 1}
						<div class="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-1 py-0.5 text-[11px] font-semibold text-slate-600 tabular-nums">
							<button
								type="button"
								disabled={activeIndex <= 0}
								aria-label="Previous file"
								onclick={() => stepQueue(-1)}
								class="cursor-pointer rounded px-1 py-0.5 hover:bg-white disabled:cursor-not-allowed disabled:opacity-35"
							>
								←
							</button>
							<span class="px-1">{activeIndex + 1}/{items.length}</span>
							<button
								type="button"
								disabled={activeIndex === -1 || activeIndex >= items.length - 1}
								aria-label="Next file"
								onclick={() => stepQueue(1)}
								class="cursor-pointer rounded px-1 py-0.5 hover:bg-white disabled:cursor-not-allowed disabled:opacity-35"
							>
								→
							</button>
						</div>
					{/if}

					{#if avgConfidence !== null}
						<span class="hidden text-[11px] font-medium text-slate-400 tabular-nums xl:inline">
							{doneCount}/{items.length} done · Avg {avgConfidence.toFixed(0)}%
						</span>
					{/if}
				</div>

				<div class="flex flex-wrap items-center gap-1.5 sm:gap-2">
					{#if isBusy}
						<button
							type="button"
							onclick={handleStopBatch}
							class="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-red-700"
						>
							<span class="h-2 w-2 rounded-xs bg-white" aria-hidden="true"></span>
							<span>Stop</span>
						</button>
					{:else}
						<button
							type="button"
							disabled={!activeItem}
							title="Run OCR on active file (Ctrl+Enter)"
							onclick={() => void handleRunActive()}
							class="inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-40"
						>
							<svg
								xmlns="http://www.w3.org/2000/svg"
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								stroke-width="2.2"
								stroke-linecap="round"
								stroke-linejoin="round"
								class="h-3.5 w-3.5"
								aria-hidden="true"
							>
								<polygon points="5 3 19 12 5 21 5 3" />
							</svg>
							<span>{activeItem?.status === 'done' ? 'Re-run OCR' : 'Run OCR'}</span>
						</button>

						{#if pendingCount > 1 || (pendingCount === 1 && activeItem?.status === 'done')}
							<button
								type="button"
								onclick={() => void handleRunBatch()}
								class="cursor-pointer rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700"
							>
								Scan All ({pendingCount})
							</button>
						{/if}
					{/if}

					<span class="hidden h-5 w-px bg-slate-200 sm:block" aria-hidden="true"></span>

					<button
						type="button"
						onclick={() => fileInputEl?.click()}
						class="cursor-pointer rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
					>
						+ Add
					</button>
					<button
						type="button"
						onclick={() => (showCameraModal = true)}
						aria-label="Open camera"
						title="Capture from camera"
						class="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
					>
						<svg
							xmlns="http://www.w3.org/2000/svg"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							stroke-width="2"
							stroke-linecap="round"
							stroke-linejoin="round"
							class="h-3.5 w-3.5 text-slate-500"
							aria-hidden="true"
						>
							<path
								d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"
							/>
							<circle cx="12" cy="13" r="3" />
						</svg>
						<span class="hidden sm:inline">Camera</span>
					</button>
					<button
						type="button"
						onclick={clearWorkspace}
						class="cursor-pointer rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-600 transition hover:border-red-200 hover:bg-red-50 hover:text-red-700"
					>
						Clear
					</button>
				</div>
			</div>

			<!-- Queue Strip (shown when multiple items) -->
			{#if items.length > 1}
				<div
					class="flex gap-2 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-2 shadow-xs"
				>
					{#each items as item (item.id)}
						<div
							class="relative flex shrink-0 items-center gap-1.5 overflow-hidden rounded-xl border px-2 py-1.5 transition {item.id ===
							activeId
								? 'border-indigo-500 bg-indigo-50/70 ring-1 ring-indigo-500/20'
								: 'border-slate-200 bg-slate-50/60 hover:bg-slate-100'}"
						>
							<button
								type="button"
								onclick={() => (activeId = item.id)}
								class="flex cursor-pointer items-center gap-2 text-left"
							>
								<img
									src={item.originalUrl}
									alt=""
									class="h-9 w-9 rounded-lg object-cover ring-1 ring-slate-200"
								/>
								<div class="w-28 min-w-0">
									<p class="truncate text-xs font-semibold text-slate-800">{item.name}</p>
									<div class="mt-0.5 flex items-center gap-1 text-[10px] font-medium tabular-nums">
										{#if item.status === 'processing'}
											<span class="h-1.5 w-1.5 animate-pulse rounded-full bg-indigo-600"></span>
											<span class="text-indigo-700">{Math.round(item.progress * 100)}%</span>
										{:else if item.status === 'done'}
											<span class="h-1.5 w-1.5 rounded-full bg-emerald-500"></span>
											<span class="text-emerald-700">{(item.confidence ?? 0).toFixed(0)}%</span>
										{:else if item.status === 'error'}
											<span class="h-1.5 w-1.5 rounded-full bg-red-500"></span>
											<span class="text-red-600">Failed</span>
										{:else}
											<span class="h-1.5 w-1.5 rounded-full bg-slate-300"></span>
											<span class="text-slate-500">Pending</span>
										{/if}
										{#if item.crop}
											<span class="ml-auto rounded bg-indigo-100 px-1 text-[9px] font-semibold text-indigo-700">
												Crop
											</span>
										{/if}
									</div>
								</div>
							</button>
							<button
								type="button"
								aria-label="Remove {item.name}"
								onclick={() => removeItem(item.id)}
								class="cursor-pointer rounded-md p-1 text-xs leading-none text-slate-400 transition hover:bg-red-50 hover:text-red-600"
							>
								✕
							</button>

							{#if item.status === 'processing'}
								<div class="absolute inset-x-0 bottom-0 h-1 bg-indigo-100">
									<div
										class="h-full bg-indigo-600 transition-all duration-150"
										style="width: {Math.round(item.progress * 100)}%"
									></div>
								</div>
							{/if}
						</div>
					{/each}
				</div>
			{/if}

			<!-- Main Side-by-Side Workspace -->
			{#if activeItem}
				<div class="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
					<!-- Left Column: Image Preview + Quick Enhance Bar + Collapsible Settings -->
					<div class="space-y-3 lg:col-span-6">
						<section class="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs sm:p-4">
							<!-- Top Preview Toolbar -->
							<div class="mb-2.5 flex flex-wrap items-center justify-between gap-2">
								<div class="flex flex-wrap items-center gap-1.5">
									<button
										type="button"
										onclick={() => (cropMode = !cropMode)}
										class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition {cropMode
											? 'bg-indigo-600 text-white'
											: 'bg-slate-100 text-slate-700 hover:bg-slate-200'}"
									>
										<svg
											xmlns="http://www.w3.org/2000/svg"
											viewBox="0 0 24 24"
											fill="none"
											stroke="currentColor"
											stroke-width="2"
											stroke-linecap="round"
											stroke-linejoin="round"
											class="h-3.5 w-3.5"
											aria-hidden="true"
										>
											<path d="M6 2v14a2 2 0 0 0 2 2h14" />
											<path d="M18 22V8a2 2 0 0 0-2-2H2" />
										</svg>
										<span>{cropMode ? 'Cancel Area' : 'Select Area'}</span>
									</button>
									{#if activeItem.crop}
										<button
											type="button"
											onclick={() => updateActiveCrop(null)}
											class="cursor-pointer rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
										>
											Reset Area
										</button>
									{/if}
								</div>

								<div class="flex flex-wrap items-center gap-1.5">
									<button
										type="button"
										aria-pressed={showOriginal}
										onclick={() => (showOriginal = !showOriginal)}
										class="cursor-pointer rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition {showOriginal
											? 'bg-slate-900 text-white'
											: 'bg-slate-100 text-slate-600 hover:bg-slate-200'}"
									>
										{showOriginal ? 'Showing Original' : 'Compare Original'}
									</button>
									{#if activeItem.words.length > 0}
										<button
											type="button"
											aria-pressed={showBoxes}
											onclick={() => (showBoxes = !showBoxes)}
											class="cursor-pointer rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition {showBoxes
												? 'bg-emerald-600 text-white'
												: 'bg-slate-100 text-slate-600 hover:bg-slate-200'}"
										>
											Highlights
										</button>
									{/if}
								</div>
							</div>

							<ImageCanvasEditor
								imageUrl={activeItem.originalUrl}
								{settings}
								crop={activeItem.crop}
								words={activeItem.words}
								ocrImageWidth={activeItem.ocrImageWidth}
								ocrImageHeight={activeItem.ocrImageHeight}
								{showBoxes}
								{showOriginal}
								{cropMode}
								{boxesStale}
								onCropChange={updateActiveCrop}
							/>

							{#if showOriginal && settingsModified}
								<p class="mt-2 rounded-lg bg-slate-100 px-2.5 py-1.5 text-center text-[11px] text-slate-600">
									Viewing original image — OCR still uses your
									<strong class="text-slate-800">{activePresetLabel}</strong> enhance settings.
								</p>
							{/if}

							{#if activeItem.words.length > 0 && showBoxes && !boxesStale}
								<div
									class="mt-2 flex flex-wrap items-center justify-center gap-3 text-[11px] text-slate-500"
								>
									<span class="inline-flex items-center gap-1">
										<span class="h-2 w-2 rounded-xs bg-emerald-500"></span> ≥85% Good
									</span>
									<span class="inline-flex items-center gap-1">
										<span class="h-2 w-2 rounded-xs bg-amber-500"></span> 60–84% Check
									</span>
									<span class="inline-flex items-center gap-1">
										<span class="h-2 w-2 rounded-xs bg-red-500"></span> &lt;60% Low
									</span>
								</div>
							{/if}

							<!-- One-Row Quick Presets & Rotate Bar -->
							<div
								class="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5"
							>
								<div class="flex flex-wrap items-center gap-1" role="group" aria-label="Quick image preset">
									{#each PRESET_CARDS as preset (preset.key)}
										<button
											type="button"
											title={preset.hint}
											aria-pressed={settings.preset === preset.key}
											onclick={() => applyPreset(preset.key)}
											class="cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-semibold transition {settings.preset ===
											preset.key
												? 'bg-indigo-600 text-white shadow-xs'
												: 'bg-slate-100 text-slate-600 hover:bg-slate-200'}"
										>
											{preset.label}
										</button>
									{/each}
								</div>

								<div class="flex flex-wrap items-center gap-1.5">
									<button
										type="button"
										title="Rotate left 90°"
										aria-label="Rotate left 90 degrees"
										onclick={() => rotateBy(-90)}
										class="cursor-pointer rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
									>
										↺ 90°
									</button>
									<button
										type="button"
										title="Rotate right 90°"
										aria-label="Rotate right 90 degrees"
										onclick={() => rotateBy(90)}
										class="cursor-pointer rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
									>
										↻ 90°
									</button>

									<span class="hidden h-4 w-px bg-slate-200 sm:block" aria-hidden="true"></span>

									<button
										type="button"
										aria-expanded={showAdvancedControls}
										aria-controls="advanced-controls-panel"
										onclick={() => void openControlsTab(controlTab)}
										class="inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition {showAdvancedControls ||
										settingsModified
											? 'border-indigo-300 bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
											: 'border-slate-200 bg-white text-slate-700 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700'}"
									>
										<svg
											xmlns="http://www.w3.org/2000/svg"
											viewBox="0 0 24 24"
											fill="none"
											stroke="currentColor"
											stroke-width="2"
											stroke-linecap="round"
											stroke-linejoin="round"
											class="h-3.5 w-3.5"
											aria-hidden="true"
										>
											<line x1="4" x2="4" y1="21" y2="14" />
											<line x1="4" x2="4" y1="10" y2="3" />
											<line x1="12" x2="12" y1="21" y2="12" />
											<line x1="12" x2="12" y1="8" y2="3" />
											<line x1="20" x2="20" y1="21" y2="16" />
											<line x1="20" x2="20" y1="12" y2="3" />
											<line x1="2" x2="6" y1="14" y2="14" />
											<line x1="10" x2="14" y1="8" y2="8" />
											<line x1="18" x2="22" y1="16" y2="16" />
										</svg>
										<span>Adjust &amp; Lang</span>
									</button>
								</div>
							</div>
						</section>

						<!-- Collapsible Fine Enhance & Engine Settings Card -->
						<section
							bind:this={controlsSectionEl}
							class="overflow-hidden rounded-2xl border transition {showAdvancedControls
								? 'border-slate-200 bg-white shadow-xs'
								: 'border-indigo-200/80 bg-white shadow-xs hover:border-indigo-300'}"
						>
							<button
								type="button"
								aria-expanded={showAdvancedControls}
								aria-controls="advanced-controls-panel"
								onclick={() => (showAdvancedControls = !showAdvancedControls)}
								class="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition {showAdvancedControls
									? 'hover:bg-slate-50/70'
									: 'bg-indigo-50/30 hover:bg-indigo-50/60'}"
							>
								<div class="flex min-w-0 items-center gap-3">
									<span
										class="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 ring-1 ring-inset ring-indigo-600/15"
									>
										<svg
											xmlns="http://www.w3.org/2000/svg"
											viewBox="0 0 24 24"
											fill="none"
											stroke="currentColor"
											stroke-width="2"
											stroke-linecap="round"
											stroke-linejoin="round"
											class="h-4 w-4"
											aria-hidden="true"
										>
											<line x1="4" x2="4" y1="21" y2="14" />
											<line x1="4" x2="4" y1="10" y2="3" />
											<line x1="12" x2="12" y1="21" y2="12" />
											<line x1="12" x2="12" y1="8" y2="3" />
											<line x1="20" x2="20" y1="21" y2="16" />
											<line x1="20" x2="20" y1="12" y2="3" />
											<line x1="2" x2="6" y1="14" y2="14" />
											<line x1="10" x2="14" y1="8" y2="8" />
											<line x1="18" x2="22" y1="16" y2="16" />
										</svg>
									</span>

									<div class="min-w-0">
										<div class="flex flex-wrap items-center gap-2">
											<span class="text-sm font-bold text-slate-900">
												More Adjustments &amp; Language
											</span>
											{#if settingsModified}
												<span
													class="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-semibold text-indigo-700"
												>
													Enhanced
												</span>
											{/if}
										</div>
										<p class="mt-0.5 truncate text-[11px] text-slate-500">
											{activePresetLabel} · {settings.rotationDeg}° · {settings.scale}× ·
											{selectedLangs.join(' + ').toUpperCase()}
										</p>
									</div>
								</div>

								<span
									class="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold transition {showAdvancedControls
										? 'bg-slate-100 text-slate-600'
										: 'bg-indigo-100/80 text-indigo-700'}"
								>
									<span>{showAdvancedControls ? 'Hide' : 'Show'}</span>
									<svg
										xmlns="http://www.w3.org/2000/svg"
										viewBox="0 0 24 24"
										fill="none"
										stroke="currentColor"
										stroke-width="2"
										stroke-linecap="round"
										stroke-linejoin="round"
										class="h-3.5 w-3.5 transition-transform {showAdvancedControls ? 'rotate-180' : ''}"
										aria-hidden="true"
									>
										<path d="m6 9 6 6 6-6" />
									</svg>
								</span>
							</button>

							{#if showAdvancedControls}
								<div id="advanced-controls-panel" class="border-t border-slate-100 p-4 pt-3">
									<div
										class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3"
									>
										<div class="inline-flex rounded-xl bg-slate-100 p-1">
											<button
												type="button"
												onclick={() => (controlTab = 'enhance')}
												class="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition {controlTab ===
												'enhance'
													? 'bg-white text-slate-900 shadow-xs'
													: 'text-slate-600 hover:text-slate-900'}"
											>
												<span>Fine Enhance</span>
												{#if settingsModified}
													<span class="h-1.5 w-1.5 rounded-full bg-indigo-600" aria-hidden="true"></span>
												{/if}
											</button>
											<button
												type="button"
												onclick={() => (controlTab = 'engine')}
												class="cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold transition {controlTab ===
												'engine'
													? 'bg-white text-slate-900 shadow-xs'
													: 'text-slate-600 hover:text-slate-900'}"
											>
												Language &amp; Scan
											</button>
										</div>

										{#if controlTab === 'enhance' && settingsModified}
											<button
												type="button"
												onclick={() => (settings = { ...DEFAULT_PREPROCESS })}
												class="cursor-pointer text-[11px] font-semibold text-indigo-600 hover:underline"
											>
												Reset defaults
											</button>
										{/if}
									</div>

									<div class="pt-3.5">
										{#if controlTab === 'enhance'}
											<div class="space-y-3.5">
												<!-- Extra Orientation & Upscale -->
												<div class="flex flex-wrap items-center gap-1.5">
													<button
														type="button"
														onclick={() => rotateBy(180)}
														class="cursor-pointer rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
													>
														180°
													</button>
													<button
														type="button"
														onclick={() => (settings = { ...settings, flipH: !settings.flipH })}
														class="cursor-pointer rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition {settings.flipH
															? 'border-indigo-500 bg-indigo-50 text-indigo-700'
															: 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}"
													>
														Flip H
													</button>

													<div class="ml-auto flex items-center gap-1 text-[11px] text-slate-500">
														<span>Upscale</span>
														{#each SCALE_OPTIONS as s (s)}
															<button
																type="button"
																onclick={() => (settings = { ...settings, scale: s })}
																class="cursor-pointer rounded-md px-2 py-1 font-mono font-semibold transition {settings.scale ===
																s
																	? 'bg-slate-900 text-white'
																	: 'bg-slate-100 text-slate-700 hover:bg-slate-200'}"
															>
																{s}×
															</button>
														{/each}
													</div>
												</div>

												<!-- Fine Adjustment Sliders -->
												<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
													<label
														class="rounded-xl border border-slate-100 bg-slate-50/70 p-2.5 text-[11px] text-slate-600"
													>
														<span class="flex justify-between font-medium">
															<span>Straighten (Deskew)</span>
															<span class="font-mono text-slate-900">{settings.fineAngleDeg}°</span>
														</span>
														<input
															type="range"
															min="-15"
															max="15"
															step="0.5"
															bind:value={settings.fineAngleDeg}
															class="mt-1.5 w-full accent-indigo-600"
														/>
													</label>

													<label
														class="rounded-xl border border-slate-100 bg-slate-50/70 p-2.5 text-[11px] text-slate-600"
													>
														<span class="flex justify-between font-medium">
															<span>Brightness</span>
															<span class="font-mono text-slate-900">{settings.brightness}</span>
														</span>
														<input
															type="range"
															min="-100"
															max="100"
															step="5"
															bind:value={settings.brightness}
															class="mt-1.5 w-full accent-indigo-600"
														/>
													</label>

													<label
														class="rounded-xl border border-slate-100 bg-slate-50/70 p-2.5 text-[11px] text-slate-600"
													>
														<span class="flex justify-between font-medium">
															<span>Contrast</span>
															<span class="font-mono text-slate-900">{settings.contrast}</span>
														</span>
														<input
															type="range"
															min="-100"
															max="100"
															step="5"
															bind:value={settings.contrast}
															class="mt-1.5 w-full accent-indigo-600"
														/>
													</label>

													<label
														class="rounded-xl border border-slate-100 bg-slate-50/70 p-2.5 text-[11px] text-slate-600"
													>
														<span class="flex items-center justify-between gap-2 font-medium">
															<span class="flex items-center gap-1.5">
																<input
																	type="checkbox"
																	bind:checked={settings.useThreshold}
																	class="h-3.5 w-3.5 rounded text-indigo-600"
																/>
																<span>B/W Threshold</span>
															</span>
															<span class="flex items-center gap-1.5">
																<span class="font-mono text-slate-900">{settings.threshold}</span>
																<button
																	type="button"
																	onclick={() => void handleAutoOtsu()}
																	class="cursor-pointer rounded-md bg-indigo-100 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 hover:bg-indigo-200"
																>
																	Auto
																</button>
															</span>
														</span>
														<input
															type="range"
															min="20"
															max="240"
															step="1"
															disabled={!settings.useThreshold}
															bind:value={settings.threshold}
															class="mt-1.5 w-full accent-indigo-600 disabled:opacity-40"
														/>
													</label>
												</div>

												<div class="flex flex-wrap items-center gap-5 pt-0.5 text-xs text-slate-600">
													<label class="flex cursor-pointer items-center gap-2">
														<input
															type="checkbox"
															bind:checked={settings.grayscale}
															class="h-3.5 w-3.5 rounded text-indigo-600"
														/>
														<span>Black &amp; white (Grayscale)</span>
													</label>
													<label class="flex cursor-pointer items-center gap-2">
														<input
															type="checkbox"
															bind:checked={settings.invert}
															class="h-3.5 w-3.5 rounded text-indigo-600"
														/>
														<span>Invert colors</span>
													</label>
												</div>
											</div>
										{:else}
											<div class="space-y-4">
												<div>
													<p class="text-xs font-semibold text-slate-800">Document Languages</p>
													<p class="mt-0.5 mb-2 text-[11px] text-slate-500">
														Pick one or more languages. Data downloads once and stays cached in your
														browser.
													</p>
													<div class="flex flex-wrap gap-1.5">
														{#each languageItems as lang (lang.code)}
															<button
																type="button"
																aria-pressed={lang.active}
																onclick={() => toggleLanguage(lang.code)}
																class="cursor-pointer rounded-lg border px-2.5 py-1 text-[11px] font-medium transition {lang.active
																	? 'border-indigo-600 bg-indigo-50 text-indigo-700'
																	: 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}"
															>
																{lang.label}
															</button>
														{/each}
													</div>
												</div>

												<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
													<label class="text-xs font-medium text-slate-700">
														Layout Mode (PSM)
														<select
															bind:value={psm}
															class="mt-1 w-full rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
														>
															{#each PSM_OPTIONS as opt (opt.value)}
																<option value={opt.value}>{opt.label} — {opt.hint}</option>
															{/each}
														</select>
													</label>

													<label class="text-xs font-medium text-slate-700">
														Allowed Characters
														<select
															bind:value={whitelistMode}
															class="mt-1 w-full rounded-xl border border-slate-300 bg-white px-2.5 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
														>
															<option value="all">All characters</option>
															<option value="digits">Numbers &amp; Currency only</option>
															<option value="custom">Custom character list</option>
														</select>
													</label>
												</div>

												{#if whitelistMode === 'custom'}
													<label class="block text-xs font-medium text-slate-700">
														Custom Characters
														<input
															type="text"
															bind:value={customWhitelist}
															placeholder="e.g. ABCDEF0123456789-"
															class="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
														/>
													</label>
												{/if}

												<div class="flex flex-wrap gap-5 pt-0.5 text-xs text-slate-600">
													<label class="flex cursor-pointer items-center gap-2">
														<input
															type="checkbox"
															bind:checked={preserveSpaces}
															class="h-3.5 w-3.5 rounded text-indigo-600"
														/>
														<span>Preserve spacing &amp; columns</span>
													</label>
													<label class="flex cursor-pointer items-center gap-2">
														<input
															type="checkbox"
															bind:checked={generatePdf}
															class="h-3.5 w-3.5 rounded text-indigo-600"
														/>
														<span>Build Searchable PDF</span>
													</label>
												</div>
											</div>
										{/if}
									</div>
								</div>
							{/if}
						</section>
					</div>

					<!-- Right Column: Result Editor, Cleanup, Entities & Integrated Export Footer -->
					<div class="lg:col-span-6">
						<section class="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs sm:p-4">
							<!-- Result Toolbar -->
							<div
								class="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3"
							>
								<div class="inline-flex rounded-xl bg-slate-100 p-1">
									<button
										type="button"
										onclick={() => (resultTab = 'editor')}
										class="cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold transition {resultTab ===
										'editor'
											? 'bg-white text-slate-900 shadow-xs'
											: 'text-slate-600 hover:text-slate-900'}"
									>
										Text
									</button>
									<button
										type="button"
										onclick={() => (resultTab = 'cleanup')}
										class="cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold transition {resultTab ===
										'cleanup'
											? 'bg-white text-slate-900 shadow-xs'
											: 'text-slate-600 hover:text-slate-900'}"
									>
										Cleanup
									</button>
									<button
										type="button"
										onclick={() => (resultTab = 'entities')}
										class="inline-flex cursor-pointer items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition {resultTab ===
										'entities'
											? 'bg-white text-slate-900 shadow-xs'
											: 'text-slate-600 hover:text-slate-900'}"
									>
										<span>Data</span>
										{#if totalExtractedCount > 0}
											<span
												class="rounded-full bg-indigo-100 px-1.5 py-0.5 text-[10px] leading-none font-bold text-indigo-700"
											>
												{totalExtractedCount}
											</span>
										{/if}
									</button>
								</div>

								<div class="flex items-center gap-1.5">
									{#if resultTab === 'editor'}
										<button
											type="button"
											disabled={activeItem.undoStack.length === 0}
											onclick={undoText}
											title="Undo text edit"
											class="cursor-pointer rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
										>
											Undo
										</button>
										<button
											type="button"
											disabled={activeItem.redoStack.length === 0}
											onclick={redoText}
											title="Redo text edit"
											class="cursor-pointer rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
										>
											Redo
										</button>
									{/if}
									<button
										type="button"
										disabled={effectiveExportScope === 'batch'
											? doneCount === 0
											: !activeItem.text}
										onclick={() => handleCopyOutput('quick-copy')}
										class="inline-flex cursor-pointer items-center gap-1 rounded-lg px-3 py-1 text-[11px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 {copiedKey ===
										'quick-copy'
											? 'bg-emerald-600 text-white'
											: 'bg-slate-900 text-white hover:bg-slate-800'}"
									>
										<span>
											{copiedKey === 'quick-copy'
												? '✓ Copied'
												: effectiveExportScope === 'batch'
													? `Copy All (${doneCount})`
													: 'Copy'}
										</span>
									</button>
								</div>
							</div>

							<!-- Stale Settings Warning -->
							{#if boxesStale}
								<div
									class="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900"
								>
									<span>Image settings or selected area changed since last scan.</span>
									<button
										type="button"
										disabled={isBusy}
										onclick={() => void handleRunActive()}
										class="cursor-pointer rounded-md bg-amber-600 px-2.5 py-1 font-semibold text-white transition hover:bg-amber-700 disabled:opacity-40"
									>
										Re-run OCR
									</button>
								</div>
							{/if}

							<!-- Stats Strip -->
							{#if activeItem.status === 'done' || activeItem.text}
								<div class="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px] font-medium">
									{#if activeItem.confidence !== null}
										<span
											class="rounded-full px-2.5 py-0.5 ring-1 ring-inset {confidenceBadgeClass(
												activeItem.confidence
											)}"
										>
											{confidenceLabel(activeItem.confidence)} · {activeItem.confidence.toFixed(1)}%
										</span>
									{/if}
									<span
										class="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-slate-600 tabular-nums"
									>
										{activeTextStats.words} words
									</span>
									<span
										class="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-slate-600 tabular-nums"
									>
										{activeTextStats.chars} chars
									</span>
									<span
										class="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-slate-600 tabular-nums"
									>
										{activeTextStats.lines} lines
									</span>
									{#if activeItem.durationMs !== undefined}
										<span
											class="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-slate-500 tabular-nums"
										>
											{(activeItem.durationMs / 1000).toFixed(2)}s
										</span>
									{/if}
								</div>
							{/if}

							<!-- Tab Content -->
							<div class="mt-3">
								{#if activeItem.status === 'processing'}
									<div
										class="flex min-h-72 flex-col items-center justify-center rounded-xl border border-indigo-100 bg-indigo-50/50 p-6 text-center"
									>
										<div
											class="mb-4 h-10 w-10 animate-spin rounded-full border-4 border-indigo-200 border-t-indigo-600"
										></div>
										<p class="text-sm font-bold text-slate-900">{activeItem.progressLabel}</p>
										<p class="mt-1 font-mono text-xs font-semibold text-indigo-700 tabular-nums">
											{Math.round(activeItem.progress * 100)}%
										</p>
										<div class="mt-3 h-2 w-full max-w-xs overflow-hidden rounded-full bg-indigo-100">
											<div
												class="h-full rounded-full bg-indigo-600 transition-all duration-150"
												style="width: {Math.round(activeItem.progress * 100)}%"
											></div>
										</div>
										<p class="mt-4 max-w-xs text-[11px] text-slate-500">
											First scan downloads language data once and saves it locally in your browser.
										</p>
										<button
											type="button"
											onclick={handleStopBatch}
											class="mt-4 cursor-pointer rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
										>
											Stop After This Page
										</button>
									</div>
								{:else if activeItem.status === 'error' && activeItem.error}
									<div
										class="flex min-h-72 flex-col items-center justify-center rounded-xl border border-red-200 bg-red-50/50 p-6 text-center"
									>
										<p class="text-sm font-bold text-red-900">Something went wrong during OCR</p>
										<p class="mt-1 max-w-sm text-xs text-red-700">{activeItem.error}</p>
										<button
											type="button"
											onclick={() => void handleRunActive()}
											class="mt-4 cursor-pointer rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700"
										>
											Retry OCR
										</button>
									</div>
								{:else if resultTab === 'editor'}
									{#if activeItem.status === 'pending' && !activeItem.text && manualEditId !== activeItem.id}
										<div
											class="flex min-h-72 flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50/60 p-6 text-center"
										>
											<div
												class="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-white text-indigo-600 shadow-xs ring-1 ring-slate-200"
											>
												<svg
													xmlns="http://www.w3.org/2000/svg"
													viewBox="0 0 24 24"
													fill="none"
													stroke="currentColor"
													stroke-width="2"
													stroke-linecap="round"
													stroke-linejoin="round"
													class="h-6 w-6"
													aria-hidden="true"
												>
													<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
													<polyline points="14 2 14 8 20 8" />
													<line x1="16" x2="8" y1="13" y2="13" />
													<line x1="16" x2="8" y1="17" y2="17" />
												</svg>
											</div>
											<p class="text-sm font-bold text-slate-900">Ready to extract text</p>
											<div class="mt-2.5 flex flex-wrap items-center justify-center gap-1.5 text-[11px]">
												<button
													type="button"
													onclick={() => void openControlsTab('engine')}
													class="cursor-pointer rounded-full border border-slate-200 bg-white px-2.5 py-0.5 font-medium text-slate-700 hover:border-indigo-300 hover:text-indigo-700"
												>
													{selectedLangs.join(' + ').toUpperCase()} · {activePsmLabel}
												</button>
												<span class="rounded-full bg-slate-100 px-2.5 py-0.5 font-medium text-slate-600">
													{activePresetLabel}
												</span>
												<span class="rounded-full bg-slate-100 px-2.5 py-0.5 font-medium text-slate-600">
													{activeItem.crop ? 'Selected area' : 'Full image'}
												</span>
											</div>

											<div class="mt-4 flex flex-wrap items-center justify-center gap-2">
												<button
													type="button"
													disabled={isBusy}
													onclick={() => void handleRunActive()}
													class="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-40"
												>
													<span>Run OCR Now</span>
												</button>
												{#if pendingCount > 1}
													<button
														type="button"
														disabled={isBusy}
														onclick={() => void handleRunBatch()}
														class="cursor-pointer rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:opacity-40"
													>
														Scan All ({pendingCount})
													</button>
												{/if}
											</div>

											<p class="mt-2.5 text-[11px] text-slate-400">
												Tip: press
												<kbd class="rounded border border-slate-200 bg-white px-1 py-0.5 font-mono text-[10px] text-slate-600">
													Ctrl+Enter
												</kbd>
												to scan quickly
											</p>

											<button
												type="button"
												onclick={() => (manualEditId = activeItem.id)}
												class="mt-2 cursor-pointer text-[11px] font-medium text-slate-500 hover:text-slate-800 hover:underline"
											>
												or type text manually
											</button>
										</div>
									{:else}
										{#if activeItem.status === 'done' && !activeItem.text}
											<div
												class="mb-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800"
											>
												No text was detected. Try switching preset to <strong>Document</strong> or
												<strong>Receipt</strong>, rotating the image, or using
												<strong>Select Area</strong>.
											</div>
										{/if}
										<textarea
											rows="14"
											aria-label="Recognized OCR text"
											value={activeItem.text}
											placeholder="Extracted text appears here — you can edit freely."
											onfocus={handleTextFocus}
											onblur={(e) => handleTextBlur(e.currentTarget.value)}
											oninput={(e) => {
												if (activeItem) patchItem(activeItem.id, { text: e.currentTarget.value });
											}}
											class="max-h-[60vh] min-h-72 w-full resize-y rounded-xl border border-slate-300 bg-slate-50/40 p-3.5 font-mono text-xs leading-relaxed text-slate-900 transition focus:border-indigo-500 focus:bg-white focus:outline-none"
										></textarea>
									{/if}
								{:else if resultTab === 'cleanup'}
									<div class="space-y-4">
										<div>
											<p class="mb-2 text-xs font-semibold text-slate-800">One-Click Cleanup</p>
											<div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
												<button
													type="button"
													disabled={!activeItem.text}
													onclick={() =>
														applyCleanup(cleanupHyphenation, 'Joined hyphenated line breaks.')}
													class="cursor-pointer rounded-xl border border-slate-200 bg-slate-50/60 p-2.5 text-left transition hover:border-indigo-300 hover:bg-indigo-50/50 disabled:cursor-not-allowed disabled:opacity-40"
												>
													<p class="text-xs font-semibold text-slate-900">Fix Hyphenation</p>
													<p class="mt-0.5 text-[10px] text-slate-500">
														Joins words split across lines
													</p>
												</button>
												<button
													type="button"
													disabled={!activeItem.text}
													onclick={() =>
														applyCleanup(
															mergeWrappedLines,
															'Merged wrapped lines into paragraphs.'
														)}
													class="cursor-pointer rounded-xl border border-slate-200 bg-slate-50/60 p-2.5 text-left transition hover:border-indigo-300 hover:bg-indigo-50/50 disabled:cursor-not-allowed disabled:opacity-40"
												>
													<p class="text-xs font-semibold text-slate-900">Merge Paragraphs</p>
													<p class="mt-0.5 text-[10px] text-slate-500">
														Removes unwanted line breaks
													</p>
												</button>
												<button
													type="button"
													disabled={!activeItem.text}
													onclick={() =>
														applyCleanup(
															trimAndNormalizeWhitespace,
															'Normalized extra spaces and blank lines.'
														)}
													class="cursor-pointer rounded-xl border border-slate-200 bg-slate-50/60 p-2.5 text-left transition hover:border-indigo-300 hover:bg-indigo-50/50 disabled:cursor-not-allowed disabled:opacity-40"
												>
													<p class="text-xs font-semibold text-slate-900">Trim Whitespace</p>
													<p class="mt-0.5 text-[10px] text-slate-500">
														Cleans double spaces &amp; gaps
													</p>
												</button>
												<button
													type="button"
													disabled={!activeItem.text}
													onclick={() =>
														applyCleanup(
															fixCommonOcrGlitches,
															'Normalized smart quotes and control chars.'
														)}
													class="cursor-pointer rounded-xl border border-slate-200 bg-slate-50/60 p-2.5 text-left transition hover:border-indigo-300 hover:bg-indigo-50/50 disabled:cursor-not-allowed disabled:opacity-40"
												>
													<p class="text-xs font-semibold text-slate-900">Normalize Quotes</p>
													<p class="mt-0.5 text-[10px] text-slate-500">
														Fixes curly quotes &amp; hidden chars
													</p>
												</button>
											</div>

											{#if activeItem.rawText && activeItem.text !== activeItem.rawText}
												<button
													type="button"
													onclick={restoreRawText}
													class="mt-2 w-full cursor-pointer rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-100"
												>
													Restore Original Unedited OCR Output
												</button>
											{/if}
										</div>

										<div class="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
											<p class="text-xs font-semibold text-slate-800">Find &amp; Replace</p>
											<div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
												<input
													type="text"
													bind:value={findQuery}
													placeholder={findUseRegex ? 'Regex pattern...' : 'Find text...'}
													class="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
												/>
												<input
													type="text"
													bind:value={replaceQuery}
													placeholder="Replace with..."
													class="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
												/>
											</div>
											<div class="flex flex-wrap items-center justify-between gap-2 pt-0.5">
												<div class="flex gap-4 text-[11px] text-slate-600">
													<label class="flex cursor-pointer items-center gap-1.5">
														<input
															type="checkbox"
															bind:checked={findCaseSensitive}
															class="h-3.5 w-3.5 rounded text-indigo-600"
														/>
														<span>Case sensitive</span>
													</label>
													<label class="flex cursor-pointer items-center gap-1.5">
														<input
															type="checkbox"
															bind:checked={findUseRegex}
															class="h-3.5 w-3.5 rounded text-indigo-600"
														/>
														<span>Regex</span>
													</label>
												</div>
												<div class="flex items-center gap-2">
													{#if findPreview.error}
														<span class="text-[11px] text-red-600">{findPreview.error}</span>
													{:else if findQuery}
														<span class="text-[11px] font-medium text-slate-600">
															{findPreview.count} match{findPreview.count === 1 ? '' : 'es'}
														</span>
													{/if}
													<button
														type="button"
														disabled={!findQuery ||
															Boolean(findPreview.error) ||
															findPreview.count === 0}
														onclick={applyReplaceAll}
														class="cursor-pointer rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-40"
													>
														Replace All
													</button>
												</div>
											</div>
										</div>
									</div>
								{:else}
									<div class="max-h-96 space-y-3 overflow-y-auto pr-1">
										{#if entityGroups.length === 0}
											<div
												class="flex min-h-60 flex-col items-center justify-center rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-10 text-center"
											>
												<p class="text-xs font-semibold text-slate-700">
													No structured data found yet
												</p>
												<p class="mt-1 max-w-xs text-[11px] text-slate-500">
													Emails, URLs, phone numbers, dates, and currency amounts detected in the
													scanned text will appear here automatically.
												</p>
											</div>
										{:else}
											{#each entityGroups as group (group.key)}
												<div class="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
													<div class="mb-2 flex items-center justify-between">
														<p class="text-xs font-bold text-slate-800">
															{group.label}
															<span class="ml-1 font-normal text-slate-500">
																({group.values.length})
															</span>
														</p>
														<button
															type="button"
															onclick={() =>
																void copyText(
																	group.values.join('\n'),
																	group.label.toLowerCase(),
																	`group-${group.key}`
																)}
															class="cursor-pointer text-[11px] font-semibold text-indigo-600 hover:underline"
														>
															{copiedKey === `group-${group.key}` ? '✓ Copied all' : 'Copy all'}
														</button>
													</div>
													<div class="flex flex-wrap gap-1.5">
														{#each group.values as val (val)}
															<button
																type="button"
																onclick={() => void copyText(val, 'value', `val-${group.key}-${val}`)}
																title="Click to copy"
																class="cursor-pointer rounded-lg border px-2.5 py-1 font-mono text-[11px] transition {copiedKey ===
																`val-${group.key}-${val}`
																	? 'border-emerald-300 bg-emerald-50 text-emerald-800'
																	: 'border-slate-200 bg-white text-slate-800 hover:border-indigo-300 hover:bg-indigo-50'}"
															>
																{copiedKey === `val-${group.key}-${val}` ? '✓ ' : ''}{val}
															</button>
														{/each}
													</div>
												</div>
											{/each}
										{/if}
									</div>
								{/if}
							</div>

							<!-- Integrated Compact Export Footer -->
							<div class="mt-3.5 border-t border-slate-100 pt-3">
								<div class="flex flex-wrap items-center justify-between gap-2">
									<div class="flex flex-wrap items-center gap-1.5">
										<span class="mr-0.5 text-[11px] font-bold tracking-wide text-slate-500 uppercase">
											Export
										</span>

										{#if doneCount > 1}
											<div class="inline-flex rounded-lg bg-slate-100 p-0.5 text-[10px] font-semibold">
												<button
													type="button"
													onclick={() => (exportScope = 'current')}
													class="cursor-pointer rounded-md px-2 py-0.5 {effectiveExportScope ===
													'current'
														? 'bg-white text-slate-900 shadow-xs'
														: 'text-slate-600'}"
												>
													This file
												</button>
												<button
													type="button"
													onclick={() => (exportScope = 'batch')}
													class="cursor-pointer rounded-md px-2 py-0.5 {effectiveExportScope ===
													'batch'
														? 'bg-white text-slate-900 shadow-xs'
														: 'text-slate-600'}"
												>
													All ({doneCount})
												</button>
											</div>
										{/if}
									</div>

									<div class="flex flex-wrap items-center gap-1.5">
										<button
											type="button"
											disabled={effectiveExportScope === 'batch'
												? doneCount === 0
												: !activeItem.text}
											onclick={() => exportFormat('txt')}
											class="cursor-pointer rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
										>
											.TXT
										</button>
										<button
											type="button"
											disabled={!activeItem.pdfBytes || effectiveExportScope === 'batch'}
											onclick={() => exportFormat('pdf')}
											title={pdfExportDisabledReason ??
												'Download PDF with an invisible selectable text layer'}
											class="cursor-pointer rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-40"
										>
											Searchable .PDF
										</button>
										<button
											type="button"
											aria-expanded={showMoreFormats}
											onclick={() => (showMoreFormats = !showMoreFormats)}
											class="cursor-pointer rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-100"
										>
											{showMoreFormats ? 'Less ▴' : 'More ▾'}
										</button>
									</div>
								</div>

								{#if showMoreFormats}
									<div
										class="mt-2.5 space-y-2 rounded-xl border border-slate-100 bg-slate-50/70 p-2.5"
									>
										<div class="flex flex-wrap items-center gap-1.5">
											<button
												type="button"
												disabled={effectiveExportScope === 'batch'
													? doneCount === 0
													: !activeItem.text}
												onclick={() => exportFormat('md')}
												class="cursor-pointer rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
											>
												Markdown (.md)
											</button>
											<button
												type="button"
												disabled={doneCount === 0 && activeItem.status !== 'done'}
												onclick={() => exportFormat('json')}
												class="cursor-pointer rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
											>
												JSON (.json)
											</button>
											<button
												type="button"
												disabled={!activeItem.tsv || effectiveExportScope === 'batch'}
												onclick={() => exportFormat('tsv')}
												class="cursor-pointer rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
											>
												TSV (.tsv)
											</button>
											<button
												type="button"
												disabled={!activeItem.hocr || effectiveExportScope === 'batch'}
												onclick={() => exportFormat('hocr')}
												class="cursor-pointer rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
											>
												hOCR (.hocr)
											</button>
										</div>
										{#if pdfExportDisabledReason}
											<p class="text-[11px] text-slate-500">
												Searchable .PDF: {pdfExportDisabledReason}
											</p>
										{/if}
									</div>
								{/if}
							</div>
						</section>
					</div>
				</div>
			{/if}
		</div>
	{/if}
</div>

<!-- Floating Status Toast -->
{#if statusMessage}
	<div
		role="status"
		aria-live="polite"
		class="fixed right-4 bottom-4 z-40 flex max-w-sm items-center gap-3 rounded-xl border border-emerald-200 bg-white px-4 py-3 text-xs font-medium text-slate-800 shadow-lg ring-1 ring-slate-900/5"
	>
		<span
			class="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-[11px] font-bold text-emerald-700"
		>
			✓
		</span>
		<span class="flex-1 leading-snug">{statusMessage}</span>
		<button
			type="button"
			onclick={dismissToast}
			aria-label="Dismiss notification"
			class="shrink-0 cursor-pointer text-slate-400 hover:text-slate-700"
		>
			✕
		</button>
	</div>
{/if}

<!-- Camera Modal -->
{#if showCameraModal}
	<CameraModal
		onCapture={(blob: Blob) => void handleCameraCapture(blob)}
		onClose={() => (showCameraModal = false)}
	/>
{/if}

<!-- PDF Page Range Modal -->
{#if pendingPdf}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<button
			type="button"
			tabindex="-1"
			aria-label="Cancel PDF import"
			onclick={() => (pendingPdf = null)}
			class="fixed inset-0 cursor-default bg-slate-900/50 backdrop-blur-sm"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="pdf-range-title"
			class="relative z-10 w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
		>
			<h2 id="pdf-range-title" class="text-base font-bold text-slate-900">Select PDF Pages</h2>
			<p class="mt-1 text-xs leading-relaxed text-slate-600">
				<strong>{pendingPdf.file.name}</strong> has {pendingPdf.pageCount} pages. Choose which pages
				to add to the OCR queue.
			</p>

			<div class="mt-3 flex flex-wrap gap-1.5">
				<button
					type="button"
					onclick={() => setQuickPdfRange('all')}
					class="cursor-pointer rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
				>
					All ({pendingPdf.pageCount})
				</button>
				{#if pendingPdf.pageCount > 5}
					<button
						type="button"
						onclick={() => setQuickPdfRange(5)}
						class="cursor-pointer rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
					>
						First 5
					</button>
				{/if}
				{#if pendingPdf.pageCount > 10}
					<button
						type="button"
						onclick={() => setQuickPdfRange(10)}
						class="cursor-pointer rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
					>
						First 10
					</button>
				{/if}
			</div>

			<input
				type="text"
				bind:value={pdfPageRangeInput}
				placeholder="e.g. 1-5, 8"
				class="mt-3 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none"
			/>

			<div class="mt-4 flex justify-end gap-2">
				<button
					type="button"
					onclick={() => (pendingPdf = null)}
					class="cursor-pointer rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
				>
					Cancel
				</button>
				<button
					type="button"
					onclick={() => void handleConfirmPdfRange()}
					class="cursor-pointer rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
				>
					Import Pages
				</button>
			</div>
		</div>
	</div>
{/if}

<!-- Leave Confirmation Modal -->
{#if showLeaveModal}
	<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
		<button
			type="button"
			tabindex="-1"
			aria-label="Cancel navigation"
			onclick={cancelLeave}
			class="fixed inset-0 cursor-default bg-slate-900/50 backdrop-blur-sm"
		></button>

		<div
			role="dialog"
			aria-modal="true"
			aria-labelledby="leave-modal-title"
			class="relative z-10 w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
		>
			<div class="flex items-start gap-3">
				<div
					class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-600"
				>
					<svg
						xmlns="http://www.w3.org/2000/svg"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
						class="h-5 w-5"
						aria-hidden="true"
					>
						<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z" />
						<path d="M12 9v4" />
						<path d="M12 17h.01" />
					</svg>
				</div>
				<div>
					<h2 id="leave-modal-title" class="text-base font-bold text-slate-900">
						Leave OCR workspace and discard results?
					</h2>
					<p class="mt-1.5 text-sm leading-relaxed text-slate-600">
						All images and extracted text live strictly in browser memory. Export your results
						before leaving this page.
					</p>
				</div>
			</div>

			<div class="mt-5 flex justify-end gap-2">
				<button
					type="button"
					onclick={cancelLeave}
					class="cursor-pointer rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
				>
					Stay Here
				</button>
				<button
					type="button"
					onclick={confirmLeave}
					class="cursor-pointer rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700"
				>
					Leave &amp; Clear
				</button>
			</div>
		</div>
	</div>
{/if}
