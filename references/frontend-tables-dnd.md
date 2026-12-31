# Frontend: Tables & Drag-and-Drop

Load when the page has a `DataTable` or anything the user drags. Styling: `frontend-styling.md` §7.

## Table of contents
- [9. dnd-kit](#9-dnd-kit)
- [10. TanStack Table](#10-tanstack-table)

---

## 9. dnd-kit

Drag state (`activeId`, `overId`) is **local component state**, scoped to the component owning `DndContext` — never global.

| Order type                                                                                         | Where it lives                 | On drop                                         |
| -------------------------------------------------------------------------------------------------- | ------------------------------ | ----------------------------------------------- |
| **Persisted** (task list, kanban position, priority — domain property, meaningful after tab close) | Query cache is source of truth | `useMutation` with optimistic update + rollback |
| **Local-only** (client-side grouping/preview, no backend concept of order)                         | Component-local state only     | No mutation, just local reorder                 |

Tell: _does this list have a meaningful order after closing and reopening the tab?_ Yes → persisted. No → local-only.

| Concern              | Convention                                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------------------------- |
| Sensors              | `useSensors` at `DndContext` level, `PointerSensor` + `KeyboardSensor` always (keyboard drag is not optional) |
| Shared sensor config | Extracted to `lib/dnd/sensors.ts` if reused across features                                                   |
| Collision detection  | Explicit strategy chosen per use case, documented with a comment                                              |

**Flags:**

- Reordered list persisted only in dnd-kit local state after drop (reverts on refetch) when it should be a domain property
- Missing `KeyboardSensor`
- Reorder mutation without optimistic update/rollback
- Unexamined default collision detection on complex nested targets

## 10. TanStack Table

| Concern               | Convention                                                                                                                                                                                                                                                                                                                                      |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| State source          | `sorting`/`columnFilters`/`pagination` synced to/from `useSearchParams` via a Zod-validated parser                                                                                                                                                                                                                                              |
| Server vs client ops  | Explicit `manualPagination`/`manualSorting`/`manualFiltering` when server-driven; client-side row models only for small, fully-loaded datasets                                                                                                                                                                                                  |
| Column defs           | `ColumnDef<T>` typed from the Zod-inferred model, in feature's `columns.tsx`                                                                                                                                                                                                                                                                    |
| Cell rendering        | Complex cells extracted to named components, not inline JSX blobs                                                                                                                                                                                                                                                                               |
| Row selection         | First column is a checkbox — drives a bulk actions toolbar (assign, delete, mark read/unread) that enables only when `selectedRows.length > 0`. State lives in local `RowSelectionState` (`useState`); promoted to URL params only if selection must survive navigation. Never Zustand — avoids two "correct" places to look for the same state |
| Reusable shell        | Generic `<DataTable<T>>` (pagination, empty/loading/error states, toolbar slot) — features supply `columns` + `data` only                                                                                                                                                                                                                       |
| Column reordering     | Draggable headers via dnd-kit                                                                                                                                                                                                                                                                                                                   |
| Filter row            | Below the header row, one control per filterable column, state flows into URL params                                                                                                                                                                                                                                                            |
| Date range filter     | Two-month side-by-side calendar (`numberOfMonths={2}`) — single-month range pickers not accepted                                                                                                                                                                                                                                                |
| Height                | Table fills remaining viewport height, body scrolls internally — page itself doesn't scroll past it                                                                                                                                                                                                                                             |
| Pagination            | Always present, server-side                                                                                                                                                                                                                                                                                                                     |
| Persisted preferences | Row height (cozy/compact) and column order persist across sessions, with a **"Reset to default"** control inside the column display/visibility selector                                                                                                                                                                                         |
| Row click             | Opens details — **modal** for small/flat payloads, **dedicated page with tabs** (grouped sections) for large/nested payloads. Document the choice per resource                                                                                                                                                                                  |
| Row actions           | Inline buttons **and** context menu, both driven from a single shared `rowActions` config — inline stays for fast access; context menu is the fallback for wide tables                                                                                                                                                                          |
| Pills/badges          | Uniform fixed width (not `w-fit`) so columns don't jitter                                                                                                                                                                                                                                                                                       |

```ts
const TableParamsSchema = z.object({
  // .catch, not .default: anyone can edit the URL, and ?page=abc should open page 1, not an error
  page: z.coerce.number().int().min(1).catch(1),
  sortBy: z.enum(["createdAt", "status", "total"]).catch("createdAt"),
  sortDir: z.enum(["asc", "desc"]).catch("desc"),
  status: z.string().optional(),
});

const orderRowActions: RowAction<Order>[] = [
  { label: "Edit", icon: Pencil, onClick: (row) => {} },
  { label: "Delete", icon: Trash, destructive: true, onClick: (row) => {} },
];
```

**Flags:**

- Sorting/filtering/pagination state in local `useState` instead of URL params (row selection is the one exception — local state is correct there per the convention above)
- Server-side pagination missing `manualPagination: true`
- `ColumnDef<any>` or untyped columns
- Inline JSX cell logic beyond a couple lines
- Reimplemented pagination/toolbar chrome instead of the shared `DataTable`
- Persisted row-height/column-order with no reset control
- Single-month date filter
- Row action present inline but missing from context menu, or vice versa
- Badge/pill width left to content
