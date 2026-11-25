# ARCHITECTURE PRINCIPLES (Blake, Oct 30 2026)
Source: Heather Adkins (Google), "Building Secure and Reliable Systems at Scale". MANDATORY alongside Design Principles (/workspace/manager/principles/DESIGN-PRINCIPLES.md), and checked in every design check before every build.

1. Failure isolation: modules are separate failure domains that reach the engine only through the module contract. One module crashing never breaks the engine or other modules.
2. Validate consequential actions: the engine rejects malformed events and writes that are too broad. No update or delete paths on the log.
3. Design for recovery: the append-only log rebuilds all state, backups and export exist, and a bad deploy rolls back through GitHub, using steps written in SETUP.md and tried once; the note says what a rollback can't undo (events already written, SQL already applied). Card ids and event formats are permanent: add or retire, never rename or reuse. A checked-in list of past ids and a test enforce this.
4. Don't overbuild: isolation must justify its complexity. One simple codebase with clear module boundaries, not microservices.
5. Least privilege: each module gets only the data access it needs, Supabase row-level security is on, and no secrets go in client code.
6. Secure defaults that don't add friction for Blake.

Revised Nov 15 2026, approved by Blake: rule 3 gains a tried-once rollback note and permanent card ids, from the Nov 15 architecture review run through the design bylaws. Six other suggestions were cut as already covered by RULES.md or the bylaws. Rule 1 gap fixed the same day: reviews now go through the module contract and window.zg exists only in test builds. Remaining direct log writes (settings, goals, practice) are pinned by a test.
