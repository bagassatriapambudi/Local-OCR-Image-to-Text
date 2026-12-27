export type OcrStatus = 'pending' | 'processing' | 'done' | 'error';

export type FilterPreset = 'original' | 'document' | 'receipt' | 'invert';

export type WhitelistMode = 'all' | 'digits' | 'custom';

export type SourceType = 'image' | 'pdf' | 'camera' | 'paste' | 'sample';

export interface PreprocessSettings {
	preset: FilterPreset;
	grayscale: boolean;
	contrast: number; // -100..100
	brightness: number; // -100..100
	useThreshold: boolean;
	threshold: number; // 0..255
	invert: boolean;
	rotationDeg: 0 | 90 | 180 | 270;
	fineAngleDeg: number; // -15..15
	flipH: boolean;
	scale: 1 | 1.5 | 2;
}

export interface NormalizedRect {
	x: number; // 0..1
	y: number; // 0..1
	width: number; // 0..1
	height: number; // 0..1
}

export interface OcrBBox {
	x0: number;
	y0: number;
	x1: number;
	y1: number;
}

export interface OcrWord {
	text: string;
	confidence: number;
	bbox: OcrBBox;
}

export interface OcrQueueItem {
	id: string;
	name: string;
	sourceType: SourceType;
	originalUrl: string;
	blob: Blob;
	width: number;
	height: number;
	pageNumber?: number;
	pageCount?: number;
	status: OcrStatus;
	progress: number;
	progressLabel: string;
	error?: string;
	text: string;
	rawText: string;
	confidence: number | null;
	words: OcrWord[];
	tsv: string;
	hocr: string;
	pdfBytes: Uint8Array | null;
	ocrImageWidth: number;
	ocrImageHeight: number;
	crop: NormalizedRect | null;
	undoStack: string[];
	redoStack: string[];
	durationMs?: number;
	settingsKey?: string;
}

export interface LanguageOption {
	code: string;
	label: string;
}

export interface PsmOption {
	value: string;
	label: string;
	hint: string;
}

export const LANGUAGE_OPTIONS: LanguageOption[] = [
	{ code: 'ind', label: 'Indonesian' },
	{ code: 'eng', label: 'English' },
	{ code: 'jpn', label: 'Japanese' },
	{ code: 'chi_sim', label: 'Chinese (Simplified)' },
	{ code: 'chi_tra', label: 'Chinese (Traditional)' },
	{ code: 'kor', label: 'Korean' },
	{ code: 'ara', label: 'Arabic' },
	{ code: 'deu', label: 'German' },
	{ code: 'fra', label: 'French' },
	{ code: 'spa', label: 'Spanish' },
	{ code: 'por', label: 'Portuguese' },
	{ code: 'rus', label: 'Russian' },
	{ code: 'nld', label: 'Dutch' },
	{ code: 'tha', label: 'Thai' },
	{ code: 'vie', label: 'Vietnamese' }
];

export const PSM_OPTIONS: PsmOption[] = [
	{ value: '3', label: 'Auto (Default)', hint: 'Fully automatic page segmentation' },
	{ value: '6', label: 'Single Block', hint: 'Uniform block of text (paragraphs/screenshots)' },
	{ value: '4', label: 'Single Column', hint: 'Variable-size text in one column' },
	{ value: '11', label: 'Sparse Text', hint: 'Receipts, labels, forms, UI screenshots' },
	{ value: '7', label: 'Single Line', hint: 'Treat image as a single text line' },
	{ value: '8', label: 'Single Word', hint: 'Treat image as a single word' }
];

export const DEFAULT_PREPROCESS: PreprocessSettings = {
	preset: 'original',
	grayscale: false,
	contrast: 0,
	brightness: 0,
	useThreshold: false,
	threshold: 165,
	invert: false,
	rotationDeg: 0,
	fineAngleDeg: 0,
	flipH: false,
	scale: 1
};

export const PREPROCESS_PRESETS: Record<
	FilterPreset,
	Pick<
		PreprocessSettings,
		'grayscale' | 'contrast' | 'brightness' | 'useThreshold' | 'threshold' | 'invert'
	>
> = {
	original: {
		grayscale: false,
		contrast: 0,
		brightness: 0,
		useThreshold: false,
		threshold: 165,
		invert: false
	},
	document: {
		grayscale: true,
		contrast: 25,
		brightness: 5,
		useThreshold: true,
		threshold: 168,
		invert: false
	},
	receipt: {
		grayscale: true,
		contrast: 45,
		brightness: 10,
		useThreshold: true,
		threshold: 155,
		invert: false
	},
	invert: {
		grayscale: true,
		contrast: 25,
		brightness: 0,
		useThreshold: false,
		threshold: 150,
		invert: true
	}
};

export function makeItemId(): string {
	return `ocr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
