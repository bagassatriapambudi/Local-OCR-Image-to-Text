<script lang="ts">
	import { onDestroy, onMount } from 'svelte';

	interface Props {
		onCapture: (blob: Blob) => void;
		onClose: () => void;
	}

	let { onCapture, onClose }: Props = $props();

	let videoEl: HTMLVideoElement | undefined = $state();
	let stream: MediaStream | null = null;
	let facingMode = $state<'environment' | 'user'>('environment');
	let errorMessage = $state<string | null>(null);
	let ready = $state(false);

	function stopStream() {
		if (stream) {
			for (const track of stream.getTracks()) track.stop();
			stream = null;
		}
		ready = false;
	}

	async function startCamera() {
		stopStream();
		errorMessage = null;

		if (!navigator.mediaDevices?.getUserMedia) {
			errorMessage = 'Camera API is not supported in this browser or context (requires HTTPS).';
			return;
		}

		try {
			stream = await navigator.mediaDevices.getUserMedia({
				video: {
					facingMode,
					width: { ideal: 1920 },
					height: { ideal: 1080 }
				},
				audio: false
			});
			if (videoEl) {
				videoEl.srcObject = stream;
				await videoEl.play();
				ready = true;
			}
		} catch (err) {
			errorMessage =
				err instanceof Error
					? `Unable to access camera: ${err.message}`
					: 'Camera permission denied.';
		}
	}

	function switchCamera() {
		facingMode = facingMode === 'environment' ? 'user' : 'environment';
		void startCamera();
	}

	function handleSnap() {
		if (!videoEl || !ready || videoEl.videoWidth === 0) return;
		const canvas = document.createElement('canvas');
		canvas.width = videoEl.videoWidth;
		canvas.height = videoEl.videoHeight;
		const ctx = canvas.getContext('2d');
		if (!ctx) return;

		ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
		canvas.toBlob((blob) => {
			if (!blob) return;
			stopStream();
			onCapture(blob);
		}, 'image/png');
	}

	function handleClose() {
		stopStream();
		onClose();
	}

	onMount(() => {
		void startCamera();
	});

	onDestroy(() => {
		stopStream();
	});
</script>

<div class="fixed inset-0 z-50 flex items-center justify-center p-4">
	<button
		type="button"
		tabindex="-1"
		aria-label="Close camera modal"
		onclick={handleClose}
		class="fixed inset-0 cursor-default bg-slate-900/60 backdrop-blur-sm"
	></button>

	<div
		role="dialog"
		aria-modal="true"
		aria-labelledby="camera-modal-title"
		class="relative z-10 w-full max-w-2xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl"
	>
		<div class="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
			<h2 id="camera-modal-title" class="text-sm font-bold text-slate-900">Capture from Camera</h2>
			<button
				type="button"
				onclick={handleClose}
				aria-label="Close"
				class="cursor-pointer rounded-lg px-2 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-100 hover:text-slate-900"
			>
				✕
			</button>
		</div>

		<div class="bg-slate-950 p-3">
			{#if errorMessage}
				<div class="rounded-xl bg-slate-900 px-4 py-16 text-center text-xs text-red-300">
					{errorMessage}
				</div>
			{:else}
				<video
					bind:this={videoEl}
					playsinline
					muted
					class="mx-auto max-h-[60vh] w-full rounded-lg object-contain"
				></video>
			{/if}
		</div>

		<div class="flex flex-wrap items-center justify-between gap-2 bg-slate-50 px-5 py-3.5">
			<button
				type="button"
				onclick={switchCamera}
				class="cursor-pointer rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
			>
				Switch Camera ({facingMode === 'environment' ? 'Back' : 'Front'})
			</button>
			<div class="flex items-center gap-2">
				<button
					type="button"
					onclick={handleClose}
					class="cursor-pointer rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
				>
					Cancel
				</button>
				<button
					type="button"
					disabled={!ready}
					onclick={handleSnap}
					class="cursor-pointer rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-40"
				>
					Capture Snapshot
				</button>
			</div>
		</div>
	</div>
</div>
