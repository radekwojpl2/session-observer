// The shortcuts dialog.
interface ShortcutSection {
  id: string;
  docs?: string; // the agent's own page of its shortcuts
  rows: ShortcutRow[];
}

// a shortcut, or the title of the ones after it ({ group })
interface ShortcutRow {
  group?: string;
  keys?: string[];
  what?: string;
  view?: string; // only while this view shows
}

interface ShortcutGroup {
  title: string;
  rows: ShortcutRow[];
}
