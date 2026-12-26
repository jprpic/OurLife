import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { HouseholdManagementService } from '../../services/household-management.service';
import { HouseholdManagementComponent } from './household-management';

describe('HouseholdManagementComponent', () => {
  let loadSlots: ReturnType<typeof vi.fn>;
  let renameHousehold: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    loadSlots = vi.fn(async () => ({
      kind: 'loaded',
      slots: [
        { key: 'slot-1', name: 'Alex', status: 'claimed' },
        { key: 'slot-2', name: 'Bea', status: 'unclaimed' },
      ],
    }));
    renameHousehold = vi.fn(async () => ({
      kind: 'failed',
      reason: 'invalid-name',
      recoverable: true,
    }));

    await TestBed.configureTestingModule({
      imports: [HouseholdManagementComponent],
      providers: [{
        provide: HouseholdManagementService,
        useValue: { loadSlots, renameHousehold, rotateInvitation: vi.fn(), leaveHousehold: vi.fn() },
      }],
    }).compileComponents();
  });

  it('shows slot status and keeps an invalid rename open with accessible feedback', async () => {
    const fixture = TestBed.createComponent(HouseholdManagementComponent);
    fixture.componentRef.setInput('householdId', 'household-1');
    fixture.componentRef.setInput('householdName', 'Family');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('Alex');
    expect(element.textContent).toContain('Claimed');
    expect(element.textContent).toContain('Bea');
    expect(element.textContent).toContain('Unclaimed');

    const input = element.querySelector<HTMLInputElement>('#household-name');
    if (input) {
      input.value = '   ';
      input.dispatchEvent(new Event('input'));
    }
    fixture.detectChanges();
    const save = Array.from(element.querySelectorAll<HTMLButtonElement>('button'))
      .find((button) => button.textContent?.includes('Save'));
    save?.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(renameHousehold).toHaveBeenCalledWith('household-1', '   ');
    expect(element.querySelector('[role="alert"]')?.textContent).toContain('Household name');
  });
});
