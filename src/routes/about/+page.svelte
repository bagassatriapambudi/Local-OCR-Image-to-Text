<script lang="ts">
	import { resolve } from '$app/paths';
	import avatar from '#lib/assets/125743117.webp';

	interface DependencyCredit {
		name: string;
		role: string;
		description: string;
		license: string;
		url: string;
	}

	const developer = {
		bio: 'See me more here ↓',
		avatarUrl: avatar,
		githubUrl: 'https://github.com/bgst-p',
		linkedinUrl: 'https://www.linkedin.com/in/bagas-satria-pambudi/'
	};

	const dependencies: DependencyCredit[] = [
		{
			name: 'tesseract.js',
			role: 'WebAssembly OCR Engine',
			description:
				'A pure JavaScript and WebAssembly port of the Tesseract OCR engine, enabling multi-language text recognition, word confidence boxes, and searchable PDF output right inside the browser.',
			license: 'Apache-2.0',
			url: 'https://www.npmjs.com/package/tesseract.js'
		},
		{
			name: 'pdfjs-dist',
			role: 'Client-Side PDF Renderer',
			description:
				'Mozilla’s PDF.js library used to read multi-page PDF documents and render selected pages onto local HTML canvases for OCR processing without uploading files.',
			license: 'Apache-2.0',
			url: 'https://www.npmjs.com/package/pdfjs-dist'
		},
		{
			name: 'SvelteKit & Svelte 5',
			role: 'Application Framework',
			description:
				'Provides fine-grained reactivity and minimal runtime overhead so the interface remains responsive during preprocessing, batch queues, and live text editing.',
			license: 'MIT',
			url: 'https://svelte.dev'
		},
		{
			name: 'Tailwind CSS',
			role: 'UI Styling',
			description:
				'Utility-first CSS framework powering the clean, responsive interface and layout components.',
			license: 'MIT',
			url: 'https://tailwindcss.com'
		}
	];
</script>

<div class="mx-auto max-w-4xl px-4 py-10">
	<header class="mb-8">
		<h1 class="text-3xl font-bold tracking-tight text-slate-900">
			About Local OCR (Image to Text)
		</h1>
		<p class="mt-2 text-base text-slate-600">
			A fast, privacy-first text extraction tool built to run entirely inside your web browser.
		</p>
	</header>

	<section class="mb-8 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
		<h2 class="text-lg font-semibold text-slate-900">How It Works &amp; Key Features</h2>
		<p class="mt-2 text-sm leading-relaxed text-slate-600">
			<strong>Local OCR</strong> processes everything locally on your device using
			<strong>WebAssembly (WASM)</strong> and background <strong>Web Workers</strong>. Your images,
			screenshots, receipts, and PDFs never leave your computer or phone.
		</p>

		<div class="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
			<div class="rounded-xl border border-slate-100 bg-slate-50/80 p-4">
				<h3 class="text-sm font-semibold text-slate-900">100% Private &amp; Zero Uploads</h3>
				<p class="mt-1 text-xs leading-relaxed text-slate-600">
					All rendering, preprocessing, and text recognition happen strictly in browser memory, with
					language packs cached locally after first use.
				</p>
			</div>

			<div class="rounded-xl border border-slate-100 bg-slate-50/80 p-4">
				<h3 class="text-sm font-semibold text-slate-900">Preprocess, Deskew &amp; ROI Crop</h3>
				<p class="mt-1 text-xs leading-relaxed text-slate-600">
					Improve scan accuracy with Document/Receipt presets, Otsu auto-thresholding, dark-mode
					inversion, rotation, fine deskew, and drag-to-select crop regions.
				</p>
			</div>

			<div class="rounded-xl border border-slate-100 bg-slate-50/80 p-4">
				<h3 class="text-sm font-semibold text-slate-900">Batch Queue &amp; Multi-Page PDF</h3>
				<p class="mt-1 text-xs leading-relaxed text-slate-600">
					Import multiple images, paste from clipboard, capture from camera, or pick specific PDF
					page ranges while inspecting word confidence highlights.
				</p>
			</div>

			<div class="rounded-xl border border-slate-100 bg-slate-50/80 p-4">
				<h3 class="text-sm font-semibold text-slate-900">Smart Cleanup &amp; Multi-Export</h3>
				<p class="mt-1 text-xs leading-relaxed text-slate-600">
					Fix broken lines, run regex Find &amp; Replace, extract emails/URLs/phones/prices, and
					export to TXT, MD, JSON, TSV, hOCR, or Searchable PDF.
				</p>
			</div>
		</div>
	</section>

	<section class="mb-8 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
		<h2 class="text-lg font-semibold text-slate-900">Open-Source Credits &amp; Dependencies</h2>
		<p class="mt-1 text-sm text-slate-600">
			This project is made possible by the following open-source libraries and tools created by the
			developer community:
		</p>

		<div class="mt-5 divide-y divide-slate-100">
			{#each dependencies as dep (dep.name)}
				<div class="py-4 first:pt-0 last:pb-0">
					<div class="flex flex-wrap items-center justify-between gap-2">
						<div class="flex items-center gap-2">
							<a
								href={dep.url}
								target="_blank"
								rel="noopener noreferrer"
								class="font-semibold text-indigo-600 hover:text-indigo-700 hover:underline"
							>
								{dep.name}
							</a>
							<span class="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
								{dep.role}
							</span>
						</div>
						<span class="text-xs text-slate-400">License: {dep.license}</span>
					</div>
					<p class="mt-1.5 text-sm leading-relaxed text-slate-600">
						{dep.description}
					</p>
				</div>
			{/each}
		</div>

		<p class="mt-5 rounded-xl bg-indigo-50/70 p-3 text-xs leading-relaxed text-indigo-900">
			Special thanks to the maintainers of
			<a
				href="https://github.com/naptha/tesseract.js"
				target="_blank"
				rel="noopener noreferrer"
				class="font-medium underline hover:text-indigo-700"
			>
				Tesseract.js
			</a>, Google’s Tesseract OCR engine, and Mozilla’s
			<a
				href="https://mozilla.github.io/pdf.js/"
				target="_blank"
				rel="noopener noreferrer"
				class="font-medium underline hover:text-indigo-700"
			>
				PDF.js
			</a>
			project for bringing fast document parsing and OCR directly to the web platform.
		</p>
	</section>

	<section class="mb-8 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
		<h2 class="text-lg font-semibold text-slate-900">About Me</h2>

		<div class="mt-4 flex flex-col items-center gap-6 sm:flex-row sm:items-start">
			<div
				class="h-24 w-24 shrink-0 overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 shadow-xs"
			>
				<img src={developer.avatarUrl} alt="developer" class="h-full w-full object-cover" />
			</div>

			<div class="flex-1 text-center sm:text-left">
				<p class="mt-2.5 text-sm leading-relaxed text-slate-600">
					{developer.bio}
				</p>

				<div class="mt-4 flex flex-wrap justify-center gap-2.5 sm:justify-start">
					<a
						href={developer.githubUrl}
						target="_blank"
						rel="noopener noreferrer"
						class="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white transition hover:bg-slate-800"
					>
						<svg
							xmlns="http://www.w3.org/2000/svg"
							viewBox="0 0 24 24"
							fill="currentColor"
							class="h-4 w-4"
							aria-hidden="true"
						>
							<path
								fill-rule="evenodd"
								d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
								clip-rule="evenodd"
							/>
						</svg>
						<span>GitHub</span>
					</a>

					<a
						href={developer.linkedinUrl}
						target="_blank"
						rel="noopener noreferrer"
						class="inline-flex items-center gap-2 rounded-lg bg-[#0A66C2] px-3.5 py-2 text-xs font-medium text-white transition hover:bg-[#004182]"
					>
						<svg
							xmlns="http://www.w3.org/2000/svg"
							viewBox="0 0 24 24"
							fill="currentColor"
							class="h-4 w-4"
							aria-hidden="true"
						>
							<path
								d="M19 3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14m-.5 15.5v-5.3a3.26 3.26 0 0 0-3.26-3.26c-.85 0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 0 1 1.4 1.4v4.93h2.75M6.88 8.56a1.68 1.68 0 0 0 1.68-1.68c0-.93-.75-1.69-1.68-1.69a1.69 1.69 0 0 0-1.69 1.69c0 .93.76 1.68 1.69 1.68m1.39 9.94v-8.37H5.5v8.37h2.77z"
							/>
						</svg>
						<span>LinkedIn</span>
					</a>
				</div>
			</div>
		</div>
	</section>

	<div>
		<a
			href={resolve('/')}
			class="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-800"
		>
			<span>← Back to OCR</span>
		</a>
	</div>
</div>
