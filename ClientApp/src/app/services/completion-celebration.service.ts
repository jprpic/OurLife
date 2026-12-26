import { Injectable } from '@angular/core';
import confetti from 'canvas-confetti';

const CELEBRATION_BURST: confetti.Options = {
    particleCount: 70,
    spread: 55,
    startVelocity: 28,
    gravity: 0.85,
    ticks: 60,
    origin: { x: 0.5, y: 0.5 },
    disableForReducedMotion: true,
};

const CANVAS_OVERLAY_STYLE = {
    position: 'fixed',
    top: '0',
    left: '0',
    width: '100%',
    height: '100%',
    pointerEvents: 'none',
    zIndex: '9999',
} as const;

@Injectable({ providedIn: 'root' })
export class CompletionCelebrationService {
    private burst: confetti.CreateTypes | null = null;

    play(): void {
        try {
            if (typeof document === 'undefined' || typeof window === 'undefined') return;
            if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

            if (!this.burst) {
                const canvas = document.createElement('canvas');
                canvas.setAttribute('aria-hidden', 'true');
                Object.assign(canvas.style, CANVAS_OVERLAY_STYLE);
                document.body.appendChild(canvas);
                this.burst = confetti.create(canvas, { resize: true, useWorker: false });
            }

            const result = this.burst(CELEBRATION_BURST);
            result?.catch(() => undefined);
        } catch {
            // Celebration is best-effort and must never affect the completion result.
        }
    }
}
