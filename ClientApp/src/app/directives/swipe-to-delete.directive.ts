import { Directive, ElementRef, HostListener, OnDestroy, output } from '@angular/core';

const swipeEngageDistance = 12;
const swipeCommitDistance = 96;

interface ActiveSwipe {
    id: number;
    startX: number;
    startY: number;
    engaged: boolean;
}

/**
 * Swipe a row left past the commit distance to request its removal.
 *
 * Only touch and pen pointers engage, so mouse drags never compete with the
 * reorder handle. Touches that begin on a button (the reorder handle, the
 * Remove control) or a checkbox belong to those controls instead.
 */
@Directive({
    selector: '[appSwipeToDelete]',
    standalone: true,
    host: { style: 'touch-action: pan-y;' },
})
export class SwipeToDeleteDirective implements OnDestroy {
    readonly swipe = output<void>();

    private activeSwipe: ActiveSwipe | null = null;

    constructor(private readonly element: ElementRef<HTMLElement>) { }

    ngOnDestroy(): void {
        this.activeSwipe = null;
        this.resetTransform();
    }

    @HostListener('pointerdown', ['$event'])
    onPointerDown(event: PointerEvent): void {
        if (this.activeSwipe) return;
        if (event.pointerType !== 'touch' && event.pointerType !== 'pen') return;
        if (!(event.target instanceof Element)) return;
        if (event.target.closest('.reorder-handle, button, input')) return;

        this.activeSwipe = {
            id: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            engaged: false,
        };
    }

    @HostListener('pointermove', ['$event'])
    onPointerMove(event: PointerEvent): void {
        const activeSwipe = this.activeSwipe;
        if (!activeSwipe || event.pointerId !== activeSwipe.id) return;

        const deltaX = event.clientX - activeSwipe.startX;
        const deltaY = event.clientY - activeSwipe.startY;

        if (!activeSwipe.engaged) {
            if (Math.abs(deltaY) > Math.abs(deltaX) && Math.abs(deltaY) > swipeEngageDistance) {
                this.reset();
                return;
            }
            if (deltaX > swipeEngageDistance) {
                this.reset();
                return;
            }
            if (Math.abs(deltaX) < swipeEngageDistance) return;

            activeSwipe.engaged = true;
            this.element.nativeElement.classList.add('swipe-engaged');
            try {
                this.element.nativeElement.setPointerCapture?.(event.pointerId);
            } catch {
                // Pointer capture is best effort; the gesture still tracks without it.
            }
        }

        if (event.cancelable) event.preventDefault();
        this.translate(Math.min(0, deltaX));
    }

    @HostListener('pointerup', ['$event'])
    onPointerUp(event: PointerEvent): void {
        const activeSwipe = this.activeSwipe;
        if (!activeSwipe || event.pointerId !== activeSwipe.id) return;

        const deltaX = event.clientX - activeSwipe.startX;
        this.activeSwipe = null;
        this.element.nativeElement.classList.remove('swipe-engaged');

        if (!activeSwipe.engaged || deltaX > -swipeCommitDistance) {
            this.resetTransform();
            return;
        }

        this.element.nativeElement.style.transform = 'translateX(-100%)';
        this.swipe.emit();
    }

    @HostListener('pointercancel', ['$event'])
    onPointerCancel(event: PointerEvent): void {
        if (this.activeSwipe?.id === event.pointerId) this.reset();
    }

    private translate(offsetPx: number): void {
        this.element.nativeElement.style.transform = `translateX(${offsetPx}px)`;
    }

    private reset(): void {
        this.activeSwipe = null;
        this.element.nativeElement.classList.remove('swipe-engaged');
        this.resetTransform();
    }

    private resetTransform(): void {
        this.element.nativeElement.style.removeProperty('transform');
    }
}
