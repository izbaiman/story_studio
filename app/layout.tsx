import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { Hanken_Grotesk, Newsreader } from 'next/font/google';
import './globals.css';

const ui = Hanken_Grotesk({ subsets: ['latin'], variable: '--ui' });
const story = Newsreader({ subsets: ['latin'], variable: '--story' });

export const metadata: Metadata = {
  title: 'Story Studio',
  description: 'Find trending stories, read a short summary, and rewrite them, turn them into multi-voice audio, and see when to post.',
  robots: { index: false },
};

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en" className={`${ui.variable} ${story.variable}`}><body>{children}</body></html>;
}
