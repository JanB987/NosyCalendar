import type { EventApi, ViewApi } from '@fullcalendar/core';

export function isTimeGrid(type: string): boolean {
  return type === 'timeGridDay' || type === 'timeGridWeek';
}

export class MobileAllDay {
  private summary: HTMLElement;
  private toggle: HTMLButtonElement;
  private more: HTMLButtonElement;
  private events: EventApi[] = [];

  constructor(private grid: HTMLElement, private collapsed: boolean, onToggle: (collapsed: boolean) => void,
    openEvents: (events: EventApi[]) => void) {
    this.summary = grid.createDiv({ cls: 'nosy-all-day-summary' });
    grid.prepend(this.summary);
    this.toggle = this.summary.createEl('button', { cls: 'nosy-all-day-toggle', attr: { type: 'button' } });
    this.more = this.summary.createEl('button', { cls: 'nosy-all-day-more', attr: { type: 'button' } });
    this.toggle.addEventListener('click', () => {
      const scroller = grid.parentElement;
      const timed = grid.querySelector('.fc-timegrid-slots');
      const top = timed?.getBoundingClientRect().top;
      // Preserve the time at the top of the usable viewport. At the start of the scroll,
      // expanding should reveal the events immediately.
      const keepTime = scroller && scroller.scrollTop > 0 && top !== undefined
        && top <= this.summary.getBoundingClientRect().bottom;
      this.collapsed = !this.collapsed;
      this.render();
      if (keepTime && timed) scroller.scrollTop += timed.getBoundingClientRect().top - top;
      onToggle(this.collapsed);
    });
    this.more.addEventListener('click', () => openEvents(this.events));
    this.render();
  }

  update(view: ViewApi, events: EventApi[]): void {
    this.events = events.filter(event => event.allDay && event.start && event.start < view.activeEnd
      && (event.end ? event.end > view.activeStart : event.start >= view.activeStart))
      .sort((a, b) => a.startStr.localeCompare(b.startStr) || a.title.localeCompare(b.title));
    this.render();
  }

  private render(): void {
    this.grid.classList.toggle('nosy-all-day-collapsed', this.collapsed);
    this.toggle.setAttribute('aria-expanded', String(!this.collapsed));
    this.toggle.textContent = `${this.collapsed ? '▸' : '▾'} All-day (${this.events.length})`;
    this.more.textContent = `+${this.events.length} more`;
    this.more.hidden = !this.collapsed || !this.events.length;
  }

  dispose(): void {
    this.grid.parentElement?.classList.remove('fc-scroller');
    this.summary.remove();
  }
}
