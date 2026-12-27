import type { Worker } from 'tesseract.js';
import type { OcrWord } from '../types/ocr';

export interface RecognizeCanvasInput {
	canvas: HTMLCanvasElement;
	langs: string[];
	psm: string;
	whitelist: string;
	preserveSpaces: boolean;
	generatePdf: boolean;
	pdfTitle?: string;
	offsetX?: number;
	offsetY?: number;
	onProgress?: (progress: number, status: string) => void;
}

export interface RecognizeCanvasOutput {
	text: string;
	confidence: number;
	words: OcrWord[];
	tsv: string;
	hocr: string;
	pdfBytes: Uint8Array | null;
	durationMs: number;
}

let activeWorker: Worker | null = null;
let activeLangKey: string | null = null;
let activeProgressCb: ((progress: number, status: string) => void) | null = null;

function formatStatusLabel(raw: string): string {
	const lower = raw.toLowerCase();
	if (lower.includes('loading tesseract core')) return 'Loading OCR core...';
	if (lower.includes('initializing tesseract')) return 'Initializing engine...';
	if (lower.includes('loading language')) return 'Downloading language data...';
	if (lower.includes('initializing api')) return 'Preparing API...';
	if (lower.includes('recognizing text')) return 'Recognizing text...';
	return raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : 'Processing...';
}

function extractWordsFromData(data: unknown, offsetX: number, offsetY: number): OcrWord[] {
	const record = data as Record<string, unknown> | null;
	if (!record) return [];

	const collect: OcrWord[] = [];
	const pushWord = (w: unknown) => {
		if (!w || typeof w !== 'object') return;
		const wr = w as {
			text?: string;
			confidence?: number;
			bbox?: { x0: number; y0: number; x1: number; y1: number };
		};
		const text = (wr.text ?? '').trim();
		if (!text || !wr.bbox) return;
		collect.push({
			text,
			confidence: typeof wr.confidence === 'number' ? wr.confidence : 0,
			bbox: {
				x0: wr.bbox.x0 + offsetX,
				y0: wr.bbox.y0 + offsetY,
				x1: wr.bbox.x1 + offsetX,
				y1: wr.bbox.y1 + offsetY
			}
		});
	};

	const blocks = record.blocks;
	if (Array.isArray(blocks) && blocks.length > 0) {
		for (const block of blocks) {
			const paragraphs = (block as { paragraphs?: unknown[] })?.paragraphs;
			if (!Array.isArray(paragraphs)) continue;
			for (const para of paragraphs) {
				const lines = (para as { lines?: unknown[] })?.lines;
				if (!Array.isArray(lines)) continue;
				for (const line of lines) {
					const words = (line as { words?: unknown[] })?.words;
					if (!Array.isArray(words)) continue;
					for (const word of words) pushWord(word);
				}
			}
		}
		if (collect.length > 0) return collect;
	}

	const fallbackWords = record.words;
	if (Array.isArray(fallbackWords)) {
		for (const word of fallbackWords) pushWord(word);
	}
	return collect;
}

async function ensureWorker(langs: string[]): Promise<Worker> {
	const normalized = [...new Set(langs.map((l) => l.trim()).filter(Boolean))].sort();
	if (normalized.length === 0) normalized.push('eng');
	const langKey = normalized.join('+');

	if (activeWorker && activeLangKey === langKey) {
		return activeWorker;
	}

	await terminateOcrWorker();

	const { createWorker } = await import('tesseract.js');
	const worker = await createWorker(langKey, 1, {
		logger: (msg) => {
			const progress = typeof msg.progress === 'number' ? Math.max(0, Math.min(1, msg.progress)) : 0;
			activeProgressCb?.(progress, formatStatusLabel(msg.status ?? ''));
		}
	});

	activeWorker = worker;
	activeLangKey = langKey;
	return worker;
}

export async function recognizeCanvas(input: RecognizeCanvasInput): Promise<RecognizeCanvasOutput> {
	const startedAt = performance.now();
	activeProgressCb = input.onProgress ?? null;

	try {
		const worker = await ensureWorker(input.langs);

		const params: Record<string, string> = {
			tessedit_pageseg_mode: input.psm,
			preserve_interword_spaces: input.preserveSpaces ? '1' : '0',
			tessedit_char_whitelist: input.whitelist
		};

		await worker.setParameters(params);

		const outputConfig = {
			text: true,
			blocks: true,
			tsv: true,
			hocr: true,
			pdf: input.generatePdf
		};

		const result = await worker.recognize(
			input.canvas,
			input.pdfTitle ? { pdfTitle: input.pdfTitle } : {},
			outputConfig
		);

		const data = result.data as unknown as Record<string, unknown>;
		const offsetX = input.offsetX ?? 0;
		const offsetY = input.offsetY ?? 0;
		const words = extractWordsFromData(data, offsetX, offsetY);

		let pdfBytes: Uint8Array | null = null;
		if (input.generatePdf) {
			const directPdf = data.pdf;
			if (directPdf instanceof Uint8Array && directPdf.length > 0) {
				pdfBytes = directPdf;
			} else if (Array.isArray(directPdf) && directPdf.length > 0) {
				pdfBytes = new Uint8Array(directPdf);
			} else {
				// Fallback for Tesseract.js v5 builds exposing getPDF()
				const legacyWorker = worker as unknown as {
					getPDF?: (title?: string) => Promise<{ data?: number[] | Uint8Array }>;
				};
				if (typeof legacyWorker.getPDF === 'function') {
					const legacy = await legacyWorker.getPDF(input.pdfTitle ?? 'OCR Document');
					if (legacy?.data && legacy.data.length > 0) {
						pdfBytes =
							legacy.data instanceof Uint8Array ? legacy.data : new Uint8Array(legacy.data);
					}
				}
			}
		}

		return {
			text: typeof data.text === 'string' ? data.text : '',
			confidence: typeof data.confidence === 'number' ? data.confidence : 0,
			words,
			tsv: typeof data.tsv === 'string' ? data.tsv : '',
			hocr: typeof data.hocr === 'string' ? data.hocr : '',
			pdfBytes,
			durationMs: Math.round(performance.now() - startedAt)
		};
	} finally {
		activeProgressCb = null;
	}
}

export async function terminateOcrWorker(): Promise<void> {
	activeProgressCb = null;
	if (activeWorker) {
		const w = activeWorker;
		activeWorker = null;
		activeLangKey = null;
		try {
			await w.terminate();
		} catch {
			// Ignore termination errors on destroyed workers
		}
	}
}
