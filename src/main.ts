import { Notice, Plugin, PluginSettingTab, Setting } from 'obsidian';
import { NosyCalendarView, VIEW_TYPE } from './view';
import { SerialSaves } from './writeback';
import { FocusedNoteTracker } from './focused-note';
import { DailyNoteResolver } from './daily-notes';
import { isRecord } from './unknown';

class DailyNotesSettings extends PluginSettingTab {
  constructor(plugin: NosyCalendarPlugin, private pattern: () => string, private savePattern: (value: string) => Promise<void>) {
    super(plugin.app, plugin);
  }

  display(): void {
    this.containerEl.replaceChildren();
    let value = this.pattern();
    new Setting(this.containerEl)
      .setName('Daily note path pattern')
      .setDesc('Leave blank to use the vault’s Daily Notes folder and format. The override uses Moment date tokens and square brackets for literal folder names.')
      .addText(text => text.setPlaceholder('[Journal]/YYYY/MM/YYYY-MM-DD').setValue(value).onChange(next => { value = next; }))
      .addButton(button => button.setButtonText('Save').onClick(async () => {
        button.setDisabled(true);
        try {
          await this.savePattern(value);
          new Notice('Daily note path pattern saved.');
        } catch {
          new Notice('Could not save the daily note path pattern.');
        } finally {
          button.setDisabled(false);
        }
      }));
  }
}

export default class NosyCalendarPlugin extends Plugin {
  async onload(): Promise<void> {
    // Documented community Style Settings discovery hook; harmless when it is absent.
    this.app.workspace.trigger('parse-style-settings');
    if (typeof this.registerBasesView !== 'function') {
      new Notice('NosyCalendar requires Obsidian 1.10.0 or later with the Bases core plugin enabled.');
      return;
    }
    const stored: unknown = await this.loadData().catch(() => null);
    let settings = isRecord(stored) ? stored : {};
    const pattern = () => typeof settings.dailyNotePathPattern === 'string' ? settings.dailyNotePathPattern.trim() : '';
    const dailyNotes = new DailyNoteResolver(this.app.vault, pattern());
    this.addSettingTab(new DailyNotesSettings(this, pattern, async value => {
      const updated = { ...settings, dailyNotePathPattern: value.trim() };
      await this.saveData(updated);
      settings = updated;
      await dailyNotes.setPattern(pattern());
    }));
    const changed = () => dailyNotes.notifyChange();
    this.registerEvent(this.app.vault.on('create', changed));
    this.registerEvent(this.app.vault.on('delete', changed));
    this.registerEvent(this.app.vault.on('rename', changed));

    const views = new Set<NosyCalendarView>();
    const saves = new SerialSaves();
    const focus = new FocusedNoteTracker(this.app, activeDocument);
    this.register(() => focus.dispose());
    this.register(() => {
      for (const view of views) view.unload();
      views.clear();
    });
    const registered = this.registerBasesView(VIEW_TYPE, {
      name: 'NosyCalendar',
      icon: 'calendar-days',
      factory: (controller, containerEl) => {
        const view = new NosyCalendarView(controller, containerEl, () => views.delete(view), saves, undefined, focus, dailyNotes);
        views.add(view);
        return view;
      }
    });
    if (!registered) new Notice('NosyCalendar could not register its layout. Enable the Bases core plugin, then reload NosyCalendar.');
  }
}
