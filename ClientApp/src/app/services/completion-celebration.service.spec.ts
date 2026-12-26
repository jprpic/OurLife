import '@angular/compiler';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const library = vi.hoisted(() => {
    const burst = vi.fn().mockResolvedValue(null);
    const create = vi.fn(() => burst);
    const confetti = Object.assign(vi.fn(), { create });
    return { burst, create, confetti };
});

vi.mock('canvas-confetti', () => ({ default: library.confetti }));

import { CompletionCelebrationService } from './completion-celebration.service';

describe('CompletionCelebrationService', () => {
    const originalMatchMedia = window.matchMedia;

    beforeEach(() => {
        library.burst.mockClear();
        library.create.mockClear();
        library.confetti.mockClear();
    });

    afterEach(() => {
        document.querySelectorAll('canvas[aria-hidden="true"]').forEach((canvas) => canvas.remove());
        window.matchMedia = originalMatchMedia;
        TestBed.resetTestingModule();
    });

    function setReducedMotion(matches: boolean): void {
        window.matchMedia = vi.fn().mockImplementation((query: string) => ({
            matches,
            media: query,
            onchange: null,
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
            addListener: vi.fn(),
            removeListener: vi.fn(),
            dispatchEvent: vi.fn(),
        }));
    }

    it('creates no canvas and invokes no library call on construction', () => {
        TestBed.configureTestingModule({});
        const service = TestBed.inject(CompletionCelebrationService);

        expect(service).toBeTruthy();
        expect(document.querySelectorAll('canvas')).toHaveLength(0);
        expect(library.create).not.toHaveBeenCalled();
        expect(library.burst).not.toHaveBeenCalled();
    });

    it('lazily creates one overlay canvas and fires the tuned burst on first play', () => {
        setReducedMotion(false);
        TestBed.configureTestingModule({});
        const service = TestBed.inject(CompletionCelebrationService);

        service.play();

        const canvases = document.querySelectorAll('canvas');
        expect(canvases).toHaveLength(1);
        const canvas = canvases[0] as HTMLCanvasElement;
        expect(canvas.getAttribute('aria-hidden')).toBe('true');
        expect(canvas.style.position).toBe('fixed');
        expect(canvas.style.pointerEvents).toBe('none');

        expect(library.create).toHaveBeenCalledTimes(1);
        expect(library.create).toHaveBeenCalledWith(canvas, { resize: true, useWorker: false });
        expect(library.burst).toHaveBeenCalledTimes(1);
        const options = library.burst.mock.calls[0][0] as Record<string, unknown>;
        expect(options['disableForReducedMotion']).toBe(true);
        expect(options['particleCount']).toBeGreaterThanOrEqual(60);
        expect(options['particleCount']).toBeLessThanOrEqual(80);
        expect(options['spread']).toEqual(expect.any(Number));
        expect(options['gravity']).toEqual(expect.any(Number));
        expect(options['ticks']).toEqual(expect.any(Number));
        expect(options['origin']).toEqual({ x: 0.5, y: 0.5 });
    });

    it('reuses the same canvas on later play calls', () => {
        setReducedMotion(false);
        TestBed.configureTestingModule({});
        const service = TestBed.inject(CompletionCelebrationService);

        service.play();
        service.play();

        expect(document.querySelectorAll('canvas')).toHaveLength(1);
        expect(library.create).toHaveBeenCalledTimes(1);
        expect(library.burst).toHaveBeenCalledTimes(2);
    });

    it('creates no canvas and invokes no library call when reduced motion is preferred', () => {
        setReducedMotion(true);
        TestBed.configureTestingModule({});
        const service = TestBed.inject(CompletionCelebrationService);

        service.play();

        expect(document.querySelectorAll('canvas')).toHaveLength(0);
        expect(library.create).not.toHaveBeenCalled();
        expect(library.burst).not.toHaveBeenCalled();
    });

    it('swallows library failures without throwing into callers', () => {
        setReducedMotion(false);
        library.burst.mockImplementationOnce(() => {
            throw new Error('canvas unavailable');
        });
        TestBed.configureTestingModule({});
        const service = TestBed.inject(CompletionCelebrationService);

        expect(() => service.play()).not.toThrow();
    });
});
