# Contact import, notes from the call

Ledgerly is an invoicing app for freelancers. This is the screen where someone brings their contacts in from a CSV.

- Stack: Next.js 16, Tailwind, Supabase. CSV is parsed client-side with Papa Parse, rows are only sent on confirm.
- Mobile-first. Most people will do this on a laptop though.
- After upload: a table of the rows found, with a checkbox each. Columns: name, email, relation.
- `relation` is an enum in the database: `known` (already someone you have invoiced) or `unknown`.
- Nothing can be imported until at least one row is ticked.
- The import runs as a job: `queued`, `processing`, `done`, `failed`. Usually under a minute for a few hundred rows.
- Team motto for the project is "One import. Every contact."
- Account is on the Pro plan, subscription status ACTIVE.
- Sample rows: Priya Shah priya@northlight.example known; Tom Reyes tom@reyes.example unknown; Mae Okafor mae@okafor.example unknown; Jon Bell jon@bellworks.example known.
