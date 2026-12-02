# Story Studio

Finds trending stories, shows a short summary and the full script, and turns them into audio with a different voice per speaker.

## Run and deploy

    npm install
    npm run dev          # http://localhost:3000
    npm test
    npx vercel login     # once, with your own account
    npx vercel deploy --prod

No keys or paid services are needed, except a free Gemini key for YouTube on a hosted site. Voices, AI summaries and rewrites run in the visitor's browser, and models download on first use:

| Feature | Model | First download |
| --- | --- | --- |
| Ready-made voices | Kokoro 82M | about 325 MB (92 MB without WebGPU) |
| Own voice | Chatterbox Turbo | about 720 MB, WebGPU only |
| AI summary | LFM2.5 1.2B | about 760 MB, WebGPU only |
| Rewrite | LFM2.5 2.6B | about 1.6 GB, WebGPU only |

## Rewrite

Turns a story into a new version that the summary, script and voices can use. *Reword it* keeps the story and changes the wording and names. *Move it to a new world* keeps the plot and changes everything else. *Make it a new story* keeps only the shape. In the last two, the writer never sees the original text, only a nameless outline, so phrases cannot carry over. The free writer runs in the browser; Gemini with your own key writes better. Small models make mistakes, so read a version before recording it.

Wording can be new while the plot is still the author's: for anything but your own story, get permission for *Reword it* and *Move it to a new world* too. LFM2.5 has its own license (free below a revenue limit).

## Video

Turns the narration into an MP4 with one picture per scene, slow camera moves, crossfades and captions. Drawing and encoding happen in the browser (Chrome or Edge).

Pictures come from the Wan model on your own PC: run `Start Picture Maker.bat` in the `video gen` folder, then press *Make the video*: it describes the scenes, makes the missing pictures and builds the video. Plain backdrops are only used if you ask for them. A picture takes about 25 seconds and a 3-second moving scene about 95 seconds on an RTX 5060. Visitors without it can add their own pictures and videos.

`studio_bridge.py` listens only on this computer, answers only this site and localhost:3000, and can only make a picture or animate one. If the site's address changes, add it to `ORIGINS` there. Finished pictures are kept in `outputs/studio`.

## Saved work

Opened stories, transcripts, rewrites, summaries, recorded lines, pictures and videos stay in the visitor's own browser (IndexedDB, `lib/keep.ts`) for two days after last use, and so do story lists. Opening a saved story never asks its source or Gemini again. Clearing the browser's site data deletes it, and each address (localhost, the hosted site) has its own. Voice samples and background music are not kept.

## Best times to post

For a subreddit, the app samples four weeks of posts from the Reddit archive (about 20 seconds, then kept for six hours) and shows how often posts took off (reached the top tenth) in each part of the week. Thin slots lean on their day and hour so a lucky post cannot win. The advice is tested: times are picked on three quarters of the period and judged on the quarter left out, and the page says so when timing makes little difference. On average the gain is modest, and no time promises views. YouTube only offers about 75 recent videos, so that page shows what channels do. TikTok and Instagram publish no such data.

## Sources

- **Reddit:** Reddit refuses anonymous requests, so posts come from the public Arctic Shift archive. Rankings use posts at least two days old, and busy subreddits are sampled.
- **YouTube:** recent videos from the channels listed in `lib/sources.ts`, ranked by views per hour, with their captions. YouTube refuses caption requests from Vercel, so there the visitor's browser asks Gemini to transcribe the video with their own free key (or they paste the transcript). On your own computer captions load without a key.
- **Story sites:** the Every Day Fiction feed.

Stories belong to their authors. Get permission before publishing audio made from them. Vercel's free plan is for personal, non-commercial use.
