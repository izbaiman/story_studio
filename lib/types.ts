export type Source = 'reddit' | 'youtube' | 'web' | 'own';
export type StoryCard = { source: Source; id: string; title: string; author: string; place: string; url: string; date: number; stat: string; words?: number };
export type Story = StoryCard & { text: string };
export type Line = { id: string; speaker: string; text: string };
export const SUBREDDITS = ['nosleep', 'tifu', 'AmItheAsshole', 'HFY', 'shortscarystories', 'MaliciousCompliance', 'ProRevenge', 'BestofRedditorUpdates', 'LetsNotMeet'];
