import { Directive, ElementRef, EventEmitter, HostListener, OnDestroy, Output } from '@angular/core';

import { ReorderDrop, ReorderPosition } from '../utils/reorder.utils';

const touchHoldDelay = 400;
const touchMoveThreshold = 8;

interface ActivePointer {
    id: number;
    source: 'pointer' | 'touch';
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    row: HTMLElement;
    handle: HTMLElement;
}

@Directive({
    selector: '[appPointerReorder]',
    standalone: true,
})
export class PointerReorderDirective implements OnDestroy {
    @Output() readonly reorderDrop = new EventEmitter<ReorderDrop>();

    private activePointer: ActivePointer | null = null;
    private holdTimer: ReturnType<typeof setTimeout> | null = null;
    private preview: HTMLElement | null = null;
    private dropTarget: { row: HTMLElement; position: ReorderPosition } | null = null;

    constructor(private readonly element: ElementRef<HTMLElement>) {}

    ngOnDestroy(): void {
        this.reset();
    }

    @HostListener('pointerdown', ['$event'])
    onPointerDown(event: PointerEvent): void {
        if (event.pointerType === 'touch') return;
        if (this.activePointer || (event.pointerType === 'mouse' && event.button !== 0)) return;
        const activePointer = this.createActivePointer(event.target, event.clientX, event.clientY, event.pointerId, 'pointer');
        if (!activePointer) return;

        event.preventDefault();
        this.activePointer = activePointer;
        activePointer.handle.setPointerCapture?.(event.pointerId);
        this.activateDrag();
    }

    @HostListener('touchstart', ['$event'])
    onTouchStart(event: TouchEvent): void {
        if (this.activePointer || !(event.target instanceof Element)) return;
        const touch = event.changedTouches[0];
        if (!touch) return;

        const activePointer = this.createActivePointer(
            event.target,
            touch.clientX,
            touch.clientY,
            touch.identifier,
            'touch',
        );
        if (!activePointer) return;

        this.activePointer = activePointer;
        this.holdTimer = setTimeout(() => {
            if (this.activePointer?.id === touch.identifier && this.activePointer.source === 'touch') {
                this.activateDrag();
            }
        }, touchHoldDelay);
    }

    @HostListener('pointermove', ['$event'])
    onPointerMove(event: PointerEvent): void {
        const activePointer = this.activePointer;
        if (!activePointer || activePointer.source !== 'pointer' || event.pointerId !== activePointer.id) return;

        activePointer.lastX = event.clientX;
        activePointer.lastY = event.clientY;
        if (this.preview) this.updateDragPosition(event.clientX, event.clientY);
    }

    @HostListener('touchmove', ['$event'])
    onTouchMove(event: TouchEvent): void {
        const activePointer = this.activePointer;
        if (!activePointer || activePointer.source !== 'touch') return;
        const touch = Array.from(event.changedTouches).find((candidate) => candidate.identifier === activePointer.id);
        if (!touch) return;

        activePointer.lastX = touch.clientX;
        activePointer.lastY = touch.clientY;
        if (!this.preview) {
            if (Math.hypot(touch.clientX - activePointer.startX, touch.clientY - activePointer.startY) > touchMoveThreshold) {
                this.reset();
            }
            return;
        }

        if (event.cancelable) event.preventDefault();
        this.updateDragPosition(touch.clientX, touch.clientY);
    }

    @HostListener('pointerup', ['$event'])
    onPointerUp(event: PointerEvent): void {
        if (this.activePointer?.source !== 'pointer' || event.pointerId !== this.activePointer.id) return;
        this.finishReorder(event.clientX, event.clientY);
    }

    @HostListener('touchend', ['$event'])
    onTouchEnd(event: TouchEvent): void {
        if (this.activePointer?.source !== 'touch') return;
        const touch = Array.from(event.changedTouches).find((candidate) => candidate.identifier === this.activePointer?.id);
        if (touch) this.finishReorder(touch.clientX, touch.clientY);
    }

    @HostListener('touchcancel')
    onTouchCancel(): void {
        if (this.activePointer?.source === 'touch') this.reset();
    }

    @HostListener('pointercancel', ['$event'])
    @HostListener('lostpointercapture', ['$event'])
    onPointerCancel(event: PointerEvent): void {
        if (this.activePointer?.source === 'pointer' && this.activePointer.id === event.pointerId) {
            this.reset();
        }
    }

    @HostListener('contextmenu', ['$event'])
    onContextMenu(event: MouseEvent): void {
        if (event.target instanceof Element && event.target.closest('.reorder-handle')) {
            event.preventDefault();
        }
    }

    private activateDrag(): void {
        const activePointer = this.activePointer;
        if (!activePointer) return;

        if (this.holdTimer) {
            clearTimeout(this.holdTimer);
            this.holdTimer = null;
        }

        activePointer.row.classList.add('pointer-dragging');
        const preview = activePointer.row.cloneNode(true) as HTMLElement;
        preview.classList.remove('pointer-dragging', 'drop-before', 'drop-after', 'keyboard-dragging', 'reorderable-row');
        preview.classList.add('reorder-preview');
        preview.removeAttribute('data-reorder-id');
        preview.setAttribute('aria-hidden', 'true');
        preview.inert = true;
        preview.removeAttribute('id');
        preview.querySelectorAll<HTMLElement>('[id]').forEach((element) => element.removeAttribute('id'));

        const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
        const maxWidth = Math.max(0, viewportWidth - 32);
        const width = Math.min(Math.max(activePointer.row.getBoundingClientRect().width, 200), maxWidth);
        preview.style.width = `${width}px`;
        document.body.appendChild(preview);
        this.preview = preview;
        this.updatePreviewPosition(activePointer.lastX, activePointer.lastY);
    }

    private createActivePointer(
        target: EventTarget | null,
        clientX: number,
        clientY: number,
        id: number,
        source: ActivePointer['source'],
    ): ActivePointer | null {
        if (!(target instanceof Element)) return null;
        const handle = target.closest<HTMLElement>('.reorder-handle');
        const row = handle?.closest<HTMLElement>('.reorderable-row');
        if (!handle || !row || !this.element.nativeElement.contains(row)) return null;

        return { id, source, startX: clientX, startY: clientY, lastX: clientX, lastY: clientY, row, handle };
    }

    private updateDragPosition(clientX: number, clientY: number): void {
        this.updatePreviewPosition(clientX, clientY);
        this.updateDropTarget(clientX, clientY);
    }

    private finishReorder(clientX: number, clientY: number): void {
        if (this.preview) this.updateDragPosition(clientX, clientY);

        const draggedId = this.activePointer?.row.dataset['reorderId'];
        const targetId = this.dropTarget?.row.dataset['reorderId'];
        const position = this.dropTarget?.position;
        this.reset();

        if (draggedId && targetId && position && draggedId !== targetId) {
            this.reorderDrop.emit({ draggedId, targetId, position });
        }
    }

    private updatePreviewPosition(clientX: number, clientY: number): void {
        if (!this.preview) return;

        const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
        const viewportHeight = window.innerHeight;
        const width = this.preview.getBoundingClientRect().width || Number.parseFloat(this.preview.style.width);
        const horizontalMargin = Math.min(width / 2 + 8, viewportWidth / 2);
        this.preview.style.left = `${Math.max(horizontalMargin, Math.min(clientX, viewportWidth - horizontalMargin))}px`;
        this.preview.style.top = `${Math.max(76, Math.min(clientY, viewportHeight - 16))}px`;
    }

    private updateDropTarget(clientX: number, clientY: number): void {
        const host = this.element.nativeElement;
        const listBounds = host.getBoundingClientRect();
        if (
            clientX < listBounds.left
            || clientX > listBounds.right
            || clientY < listBounds.top
            || clientY > listBounds.bottom
        ) {
            this.setDropTarget(null);
            return;
        }

        const draggedId = this.activePointer?.row.dataset['reorderId'];
        const rows = Array.from(host.querySelectorAll<HTMLElement>('.reorderable-row'))
            .filter((row) => row.dataset['reorderId'] !== draggedId);
        for (const row of rows) {
            const bounds = row.getBoundingClientRect();
            if (clientY < bounds.top + bounds.height / 2) {
                this.setDropTarget({ row, position: 'before' });
                return;
            }
        }

        const lastRow = rows[rows.length - 1];
        this.setDropTarget(lastRow ? { row: lastRow, position: 'after' } : null);
    }

    private setDropTarget(target: { row: HTMLElement; position: ReorderPosition } | null): void {
        if (this.dropTarget?.row === target?.row && this.dropTarget?.position === target?.position) return;

        this.dropTarget?.row.classList.remove('drop-before', 'drop-after');
        this.dropTarget = target;
        target?.row.classList.add(target.position === 'before' ? 'drop-before' : 'drop-after');
    }

    private reset(): void {
        if (this.holdTimer) {
            clearTimeout(this.holdTimer);
            this.holdTimer = null;
        }
        this.activePointer?.row.classList.remove('pointer-dragging');
        this.setDropTarget(null);
        this.preview?.remove();
        this.preview = null;
        this.activePointer = null;
    }
}
