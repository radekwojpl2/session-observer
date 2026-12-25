// The tags of a session, and the tag settings, as tags.json keeps them (tags-repository.js).

export interface TagEntry {
  id: string;
  tags: string[];
  by: 'model' | 'you';
  turn: number | null;
  stage?: 'first' | 'end' | null;
  at: string;
  model?: string | null; // not there for tags you set
}

export interface TagSettings {
  on: boolean;
  hidden: string[];
}

export interface StoredTags extends TagSettings {
  since: string | null;
  sessions: Map<string, TagEntry>;
}

export interface TagDefinition {
  id: string;
  definition: string;
}

// what GET /api/tags answers
export interface TagState extends TagSettings {
  tags: TagDefinition[];
  other: string;
  waiting: number;
}
