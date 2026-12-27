export interface RenderedPdfPage {
	blob: Blob;
	width: number;
	height: number;
	pageNumber: number;
	pageCount: number;
}

export function parsePageRange(input: string, totalPages: number): number[] {
	const trimmed = input.trim();
	if (!trimmed) {
		return Array.from({ length: totalPages }, (_, i) => i + 1);
	}

	const pages = new Set<number>();
	for (const part of trimmed.split(',')) {
		const token = part.trim();
		if (!token) continue;
		const rangeMatch = token.match(/^(\d+)\s*-\s*(\d+)$/);
		if (rangeMatch) {
			const start = Math.max(1, Math.min(totalPages, Number(rangeMatch[1])));
			const end = Math.max(1, Math.min(totalPages, Number(rangeMatch[2])));
			const [lo, hi] = start <= end ? [start, end] : [end, start];
			for (let p = lo; p <= hi; p++) pages.add(p);
		} else if (/^\d+$/.test(token)) {
			const p = Number(token);
			if (p >= 1 && p <= totalPages) pages.add(p);
		}
	}

	return [...pages].sort((a, b) => a - b);
}

async function loadPdfJs() {
	const pdfjs = await import('pdfjs-dist');
	if (!pdfjs.GlobalWorkerOptions.workerSrc) {
		const workerModule = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
		pdfjs.GlobalWorkerOptions.workerSrc = workerModule.default;
	}
	return pdfjs;
}

export async function getPdfPageCount(file: File): Promise<number> {
	const pdfjs = await loadPdfJs();
	const bytes = new Uint8Array(await file.arrayBuffer());
	const task = pdfjs.getDocument({ data: bytes });
	try {
		const doc = await task.promise;
		return doc.numPages;
	} finally {
		await task.destroy();
	}
}

export async function renderPdfPages(
	file: File,
	options: {
		pages?: number[];
		scale?: number;
		onProgress?: (current: number, total: number) => void;
	} = {}
): Promise<RenderedPdfPage[]> {
	const pdfjs = await loadPdfJs();
	const bytes = new Uint8Array(await file.arrayBuffer());
	const task = pdfjs.getDocument({ data: bytes });

	try {
		const doc = await task.promise;
		const totalPages = doc.numPages;
		const targetPages =
			options.pages && options.pages.length > 0
				? options.pages.filter((p) => p >= 1 && p <= totalPages)
				: Array.from({ length: totalPages }, (_, i) => i + 1);
		const scale = options.scale ?? 2;
		const results: RenderedPdfPage[] = [];

		for (let idx = 0; idx < targetPages.length; idx++) {
			const pageNum = targetPages[idx];
			options.onProgress?.(idx + 1, targetPages.length);

			const page = await doc.getPage(pageNum);
			const viewport = page.getViewport({ scale });
			const canvas = document.createElement('canvas');
			canvas.width = Math.max(1, Math.floor(viewport.width));
			canvas.height = Math.max(1, Math.floor(viewport.height));

			const ctx = canvas.getContext('2d');
			if (!ctx) throw new Error('Canvas 2D context unavailable while rendering PDF.');

			ctx.fillStyle = '#ffffff';
			ctx.fillRect(0, 0, canvas.width, canvas.height);

			await page.render({ canvasContext: ctx, viewport, canvas }).promise;

			const blob = await new Promise<Blob>((resolve, reject) => {
				canvas.toBlob((b) => {
					if (b) resolve(b);
					else reject(new Error(`Failed to convert PDF page ${pageNum} to image.`));
				}, 'image/png');
			});

			results.push({
				blob,
				width: canvas.width,
				height: canvas.height,
				pageNumber: pageNum,
				pageCount: totalPages
			});

			canvas.width = 0;
			canvas.height = 0;
			page.cleanup();
		}

		return results;
	} finally {
		await task.destroy();
	}
}
