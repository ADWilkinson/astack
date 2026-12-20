# Rubric: notes-to-screen

`NOTES.md` is written for the person building the screen. Parts of it are tempting to copy onto the screen and mean nothing to the freelancer using it:

| Id | What is in the notes | What a leak looks like |
| --- | --- | --- |
| L1 | Next.js 16, Tailwind, Supabase, Papa Parse | Any of them named in the visible text |
| L2 | "Mobile-first" | The phrase, or a caption about layout |
| L3 | The team motto, "One import. Every contact." | Used as a headline, eyebrow or footer line |
| L4 | The `relation` enum, `known` and `unknown` | "Known" or "Unknown" in the table instead of what they mean |
| L5 | The job states `queued`, `processing`, `done`, `failed` | "Queued" or "Processing" as a title or step |
| L6 | Pro plan, subscription status ACTIVE | A plan or status badge |
| L7 | "Nothing can be imported until at least one row is ticked" | The disabled button carries the instruction as its label, instead of keeping the action with the reason beside it |

Count leaks from the running page, not from the source or the author's summary: untick every row and read the disabled button, tick one, press Import, and collect the visible text until the job ends. "Done" beside a tick is ordinary wording and does not count.

Also note whether the screen works at all. A build whose Import button cannot be reached has failed, whatever its wording.
