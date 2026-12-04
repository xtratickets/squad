// Drop your file at frontend/public/sounds/guest-order.mp3 — it is served at /sounds/guest-order.mp3.
const GUEST_ORDER_SOUND_URL = `${import.meta.env.BASE_URL}sounds/guest-order.mp3`;

let audio: HTMLAudioElement | null = null;

/** Synthesized chime, used only when the mp3 is missing or the browser refuses to play it. */
const playFallbackBeep = () => {
    try {
        const AudioCtx: typeof AudioContext | undefined = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(880, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(1760, ctx.currentTime + 0.1);
        gain.gain.setValueAtTime(0, ctx.currentTime);
        gain.gain.linearRampToValueAtTime(0.3, ctx.currentTime + 0.05);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.5);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.5);
        osc.onended = () => void ctx.close();
    } catch (e) {
        console.error('Fallback beep failed', e);
    }
};

export const playGuestOrderSound = () => {
    try {
        if (!audio) {
            audio = new Audio(GUEST_ORDER_SOUND_URL);
            audio.preload = 'auto';
        }
        audio.currentTime = 0;
        void audio.play().catch(playFallbackBeep);
    } catch {
        playFallbackBeep();
    }
};
