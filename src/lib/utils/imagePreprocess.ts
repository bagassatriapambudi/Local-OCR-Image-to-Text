import type { NormalizedRect, PreprocessSettings } from '../types/ocr';

const MAX_CANVAS_SIDE = 4096;

export interface RenderedPreprocessResult {
	canvas: HTMLCanvasElement;
	fullWidth: number;
	fullHeight: number;
	offsetX: number;
	offsetY: number;
}

export function loadImageElement(url: string): Promise<HTMLImageElement> {
	return new Promise((resolve, reject) => {
		const img = new Image();
		img.decoding = 'async';
		img.onload = () => resolve(img);
		img.onerror = () => reject(new Error('Failed to decode image file.'));
		img.src = url;
	});
}

export function getImageDimensions(url: string): Promise<{ width: number; height: number }> {
	return loadImageElement(url).then((img) => ({
		width: img.naturalWidth,
		height: img.naturalHeight
	}));
}

export function getSettingsSignature(
	settings: PreprocessSettings,
	crop: NormalizedRect | null
): string {
	return JSON.stringify({
		g: settings.grayscale,
		c: settings.contrast,
		b: settings.brightness,
		ut: settings.useThreshold,
		t: settings.threshold,
		i: settings.invert,
		r: settings.rotationDeg,
		a: settings.fineAngleDeg,
		f: settings.flipH,
		s: settings.scale,
		crop: crop
			? [
					Number(crop.x.toFixed(3)),
					Number(crop.y.toFixed(3)),
					Number(crop.width.toFixed(3)),
					Number(crop.height.toFixed(3))
				]
			: null
	});
}

function clampByte(n: number): number {
	return n < 0 ? 0 : n > 255 ? 255 : n;
}

export function computeOtsuThreshold(imageData: ImageData): number {
	const data = imageData.data;
	const histogram = new Uint32Array(256);
	const total = imageData.width * imageData.height;
	if (total === 0) return 165;

	for (let i = 0; i < data.length; i += 4) {
		const gray = Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
		histogram[gray]++;
	}

	let sum = 0;
	for (let t = 0; t < 256; t++) {
		sum += t * histogram[t];
	}

	let sumB = 0;
	let wB = 0;
	let maxVar = -1;
	let bestThreshold = 128;

	for (let t = 0; t < 256; t++) {
		wB += histogram[t];
		if (wB === 0) continue;
		const wF = total - wB;
		if (wF === 0) break;

		sumB += t * histogram[t];
		const mB = sumB / wB;
		const mF = (sum - sumB) / wF;
		const betweenVar = wB * wF * (mB - mF) * (mB - mF);

		if (betweenVar > maxVar) {
			maxVar = betweenVar;
			bestThreshold = t;
		}
	}

	return bestThreshold;
}

export function renderPreprocessedCanvas(
	img: HTMLImageElement,
	settings: PreprocessSettings,
	crop?: NormalizedRect | null,
	skipThreshold = false
): RenderedPreprocessResult {
	let baseW = img.naturalWidth * settings.scale;
	let baseH = img.naturalHeight * settings.scale;

	const swap = settings.rotationDeg === 90 || settings.rotationDeg === 270;
	const rotW = swap ? baseH : baseW;
	const rotH = swap ? baseW : baseH;

	const fineRad = (settings.fineAngleDeg * Math.PI) / 180;
	const absCos = Math.abs(Math.cos(fineRad));
	const absSin = Math.abs(Math.sin(fineRad));

	let fullW = Math.max(1, Math.round(rotW * absCos + rotH * absSin));
	let fullH = Math.max(1, Math.round(rotW * absSin + rotH * absCos));

	const maxSide = Math.max(fullW, fullH);
	if (maxSide > MAX_CANVAS_SIDE) {
		const safeFactor = MAX_CANVAS_SIDE / maxSide;
		baseW *= safeFactor;
		baseH *= safeFactor;
		fullW = Math.max(1, Math.round(fullW * safeFactor));
		fullH = Math.max(1, Math.round(fullH * safeFactor));
	}


	const fullCanvas = document.createElement('canvas');
	fullCanvas.width = fullW;
	fullCanvas.height = fullH;
	const ctx = fullCanvas.getContext('2d', { willReadFrequently: true });
	if (!ctx) {
		return { canvas: fullCanvas, fullWidth: fullW, fullHeight: fullH, offsetX: 0, offsetY: 0 };
	}

	// Fill white backdrop so rotated corners stay clean for OCR
	ctx.fillStyle = settings.invert ? '#000000' : '#ffffff';
	ctx.fillRect(0, 0, fullW, fullH);

	ctx.save();
	ctx.translate(fullW / 2, fullH / 2);
	const totalRad = ((settings.rotationDeg + settings.fineAngleDeg) * Math.PI) / 180;
	ctx.rotate(totalRad);
	if (settings.flipH) ctx.scale(-1, 1);
	ctx.imageSmoothingEnabled = true;
	ctx.imageSmoothingQuality = 'high';
	ctx.drawImage(img, -baseW / 2, -baseH / 2, baseW, baseH);
	ctx.restore();

	const applyThreshold = settings.useThreshold && !skipThreshold;
	const needsPixelPass =
		settings.grayscale ||
		settings.contrast !== 0 ||
		settings.brightness !== 0 ||
		settings.invert ||
		applyThreshold;

	if (needsPixelPass) {
		const imageData = ctx.getImageData(0, 0, fullW, fullH);
		const data = imageData.data;
		const brightShift = settings.brightness * 2.55;
		const contrastVal = settings.contrast * 2.55;
		const contrastFactor = (259 * (contrastVal + 255)) / (255 * (259 - contrastVal));
		const thresh = settings.threshold;

		for (let i = 0; i < data.length; i += 4) {
			let r = clampByte(contrastFactor * (data[i] + brightShift - 128) + 128);
			let g = clampByte(contrastFactor * (data[i + 1] + brightShift - 128) + 128);
			let b = clampByte(contrastFactor * (data[i + 2] + brightShift - 128) + 128);

			if (settings.grayscale || applyThreshold) {
				let gray = 0.299 * r + 0.587 * g + 0.114 * b;
				if (settings.invert) gray = 255 - gray;
				if (applyThreshold) gray = gray >= thresh ? 255 : 0;
				r = gray;
				g = gray;
				b = gray;
			} else if (settings.invert) {
				r = 255 - r;
				g = 255 - g;
				b = 255 - b;
			}

			data[i] = r;
			data[i + 1] = g;
			data[i + 2] = b;
		}
		ctx.putImageData(imageData, 0, 0);
	}

	if (crop && crop.width > 0.01 && crop.height > 0.01) {
		const ox = Math.max(0, Math.min(fullW - 1, Math.round(crop.x * fullW)));
		const oy = Math.max(0, Math.min(fullH - 1, Math.round(crop.y * fullH)));
		const cw = Math.max(1, Math.min(fullW - ox, Math.round(crop.width * fullW)));
		const ch = Math.max(1, Math.min(fullH - oy, Math.round(crop.height * fullH)));

		const cropCanvas = document.createElement('canvas');
		cropCanvas.width = cw;
		cropCanvas.height = ch;
		const cctx = cropCanvas.getContext('2d');
		if (cctx) {
			cctx.drawImage(fullCanvas, ox, oy, cw, ch, 0, 0, cw, ch);
		}
		return { canvas: cropCanvas, fullWidth: fullW, fullHeight: fullH, offsetX: ox, offsetY: oy };
	}

	return { canvas: fullCanvas, fullWidth: fullW, fullHeight: fullH, offsetX: 0, offsetY: 0 };
}

export async function generateSampleReceiptBlob(): Promise<Blob> {
	const canvas = document.createElement('canvas');
	canvas.width = 920;
	canvas.height = 680;
	const ctx = canvas.getContext('2d');
	if (!ctx) throw new Error('Canvas 2D context unavailable.');

	// Light paper background
	ctx.fillStyle = '#faf8f3';
	ctx.fillRect(0, 0, canvas.width, canvas.height);

	// Outer receipt card
	ctx.fillStyle = '#ffffff';
	ctx.strokeStyle = '#d6d3d1';
	ctx.lineWidth = 2;
	ctx.fillRect(48, 36, 824, 608);
	ctx.strokeRect(48, 36, 824, 608);

	ctx.fillStyle = '#18181b';
	ctx.font = 'bold 34px "Courier New", monospace';
	ctx.fillText('KOPI NUSANTARA ROASTERY', 90, 102);

	ctx.font = '21px "Courier New", monospace';
	ctx.fillStyle = '#3f3f46';
	ctx.fillText('Jl. Slamet Riyadi No. 142, Surakarta', 90, 138);
	ctx.fillText('Tel: +62 812-3456-7890   Date: 27/12/2026', 90, 168);
	ctx.fillText('Email: halo@kopinusantara.id', 90, 198);
	ctx.fillText('Web: https://kopinusantara.id/menu', 90, 228);

	ctx.strokeStyle = '#71717a';
	ctx.setLineDash([8, 6]);
	ctx.beginPath();
	ctx.moveTo(90, 256);
	ctx.lineTo(820, 256);
	ctx.stroke();
	ctx.setLineDash([]);

	ctx.fillStyle = '#18181b';
	ctx.font = '23px "Courier New", monospace';
	const rows = [
		['2x Kopi Susu Gula Aren', 'Rp 48.000'],
		['1x V60 Single Origin Flores', 'Rp 32.000'],
		['1x Croissant Almond Butter', 'Rp 28.000'],
		['1x Mineral Water 600ml', 'Rp 8.000']
	];
	let y = 304;
	for (const [label, price] of rows) {
		ctx.fillText(label, 90, y);
		ctx.textAlign = 'right';
		ctx.fillText(price, 820, y);
		ctx.textAlign = 'left';
		y += 42;
	}

	ctx.strokeStyle = '#71717a';
	ctx.setLineDash([8, 6]);
	ctx.beginPath();
	ctx.moveTo(90, 474);
	ctx.lineTo(820, 474);
	ctx.stroke();
	ctx.setLineDash([]);

	ctx.font = 'bold 28px "Courier New", monospace';
	ctx.fillText('TOTAL', 90, 520);
	ctx.textAlign = 'right';
	ctx.fillText('Rp 116.000', 820, 520);
	ctx.textAlign = 'left';

	ctx.font = '20px Arial, sans-serif';
	ctx.fillStyle = '#52525b';
	ctx.fillText('Note: Please verify your receipt before leav-', 90, 574);
	ctx.fillText('ing the counter. Thank you for visiting!', 90, 602);

	return new Promise((resolve, reject) => {
		canvas.toBlob((blob) => {
			if (blob) resolve(blob);
			else reject(new Error('Failed to generate sample image blob.'));
		}, 'image/png');
	});
}
