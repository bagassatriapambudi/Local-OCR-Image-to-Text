import type { OcrQueueItem } from '../types/ocr';

export interface TextStats {
	chars: number;
	charsNoSpaces: number;
	words: number;
	lines: number;
}

export interface ExtractedEntities {
	emails: string[];
	urls: string[];
	phones: string[];
	dates: string[];
	currencies: string[];
}

export interface ReplaceResult {
	text: string;
	count: number;
	error?: string;
}

export function stripExtension(filename: string): string {
	return filename.replace(/\.[^.]+$/, '') || filename;
}

export function computeTextStats(text: string): TextStats {
	if (!text) return { chars: 0, charsNoSpaces: 0, words: 0, lines: 0 };
	const chars = text.length;
	const charsNoSpaces = text.replace(/\s+/g, '').length;
	const trimmed = text.trim();
	const words = trimmed ? trimmed.split(/\s+/).length : 0;
	const lines = text.split(/\r?\n/).length;
	return { chars, charsNoSpaces, words, lines };
}

export function cleanupHyphenation(text: string): string {
	return text.replace(/([A-Za-zÀ-ÿ])-\s*\r?\n\s*([a-zà-ÿ])/g, '$1$2');
}

export function mergeWrappedLines(text: string): string {
	const normalized = text.replace(/\r\n/g, '\n');
	return normalized
		.split(/\n{2,}/)
		.map((block) =>
			block
				.split('\n')
				.map((line) => line.trim())
				.filter(Boolean)
				.join(' ')
		)
		.filter(Boolean)
		.join('\n\n');
}

export function trimAndNormalizeWhitespace(text: string): string {
	return text
		.replace(/\r\n/g, '\n')
		.split('\n')
		.map((line) => line.replace(/[ \t]{2,}/g, ' ').trim())
		.join('\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
}

export function fixCommonOcrGlitches(text: string): string {
	return text
		.replace(/\f/g, '\n\n')
		.replace(/[“”]/g, '"')
		.replace(/[‘’]/g, "'")
		.replace(/[\u200B-\u200D\uFEFF]/g, '')
		.replace(/\u00A0/g, ' ');
}

function escapeRegExp(str: string): string {
	return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function countFindMatches(
	text: string,
	opts: { find: string; caseSensitive: boolean; useRegex: boolean }
): { count: number; error?: string } {
	if (!opts.find) return { count: 0 };
	try {
		const flags = opts.caseSensitive ? 'g' : 'gi';
		const pattern = opts.useRegex ? opts.find : escapeRegExp(opts.find);
		const regex = new RegExp(pattern, flags);
		let count = 0;
		let match: RegExpExecArray | null;
		while ((match = regex.exec(text)) !== null) {
			count++;
			if (match[0].length === 0) regex.lastIndex++;
			if (count > 50_000) break;
		}
		return { count };
	} catch (err) {
		return { count: 0, error: err instanceof Error ? err.message : 'Invalid regex.' };
	}
}

export function findAndReplaceText(
	text: string,
	opts: { find: string; replace: string; caseSensitive: boolean; useRegex: boolean }
): ReplaceResult {
	if (!opts.find) return { text, count: 0 };
	const check = countFindMatches(text, opts);
	if (check.error) return { text, count: 0, error: check.error };
	if (check.count === 0) return { text, count: 0 };

	const flags = opts.caseSensitive ? 'g' : 'gi';
	const pattern = opts.useRegex ? opts.find : escapeRegExp(opts.find);
	const regex = new RegExp(pattern, flags);
	const next = opts.useRegex
		? text.replace(regex, opts.replace)
		: text.replace(regex, () => opts.replace);
	return { text: next, count: check.count };
}

function uniqueMatches(input: string, regex: RegExp): string[] {
	const found = new Set<string>();
	const cloned = new RegExp(regex.source, regex.flags);
	let match: RegExpExecArray | null;
	while ((match = cloned.exec(input)) !== null) {
		const value = match[0].trim();
		if (value) found.add(value);
		if (match[0].length === 0) cloned.lastIndex++;
	}
	return [...found];
}

export function extractEntities(text: string): ExtractedEntities {
	if (!text.trim()) {
		return { emails: [], urls: [], phones: [], dates: [], currencies: [] };
	}

	const emails = uniqueMatches(text, /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g);
	const urls = uniqueMatches(text, /https?:\/\/[^\s"'<>)\]]+/gi);
	const phones = uniqueMatches(
		text,
		/(?:\+?\d{1,3}[\s.-]?)?(?:\(?\d{2,4}\)?[\s.-]?)\d{3,4}[\s.-]?\d{3,5}/g
	).filter((p) => p.replace(/\D/g, '').length >= 8 && p.replace(/\D/g, '').length <= 15);

	const dates = uniqueMatches(
		text,
		/\b(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}[/-]\d{1,2}[/-]\d{1,2})\b/g
	);

	const currencies = uniqueMatches(
		text,
		/(?:Rp\.?\s?|IDR\s?|\$|€|£|¥)\d{1,3}(?:[.,]\d{3})*(?:[.,]\d{2})?/gi
	);

	return { emails, urls, phones, dates, currencies };
}

export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
	const buffer = new ArrayBuffer(bytes.byteLength);
	new Uint8Array(buffer).set(bytes);
	return buffer;
}

export function downloadBlob(blob: Blob, filename: string): void {
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = filename;
	a.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadText(content: string, filename: string, mime = 'text/plain;charset=utf-8') {
	const blob = new Blob([content], { type: mime });
	downloadBlob(blob, filename);
}

export function buildBatchPlainText(items: OcrQueueItem[]): string {
	return items
		.filter((i) => i.status === 'done')
		.map((i) => `=== ${i.name} ===\n${i.text.trim()}`)
		.join('\n\n');
}

export function buildBatchMarkdown(items: OcrQueueItem[]): string {
	return items
		.filter((i) => i.status === 'done')
		.map((i) => {
			const confLabel = i.confidence !== null ? ` (confidence: ${i.confidence.toFixed(1)}%)` : '';
			return `## ${i.name}${confLabel}\n\n${i.text.trim()}`;
		})
		.join('\n\n---\n\n');
}

export function buildBatchJson(items: OcrQueueItem[]): string {
	const payload = items
		.filter((i) => i.status === 'done')
		.map((i) => ({
			name: i.name,
			sourceType: i.sourceType,
			pageNumber: i.pageNumber ?? null,
			confidence: i.confidence,
			width: i.ocrImageWidth || i.width,
			height: i.ocrImageHeight || i.height,
			durationMs: i.durationMs ?? null,
			text: i.text,
			words: i.words
		}));
	return JSON.stringify(payload, null, 2);
}
