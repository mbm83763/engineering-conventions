# Backend: Design Patterns & SOLID

Load when a feature needs one of the optional folders, or when setting up `app/core/`. The conditions
that call for each folder are in `backend-architecture.md` → Read this first. File names are the
Hono/TypeScript ones; the stack's own file has the others.

## Optional folders

* **state-machine.ts** (optional) → owns transitions when — and only when —
  the resource actually has more than one lifecycle state (e.g. an order
  going `pending → paid → shipped → delivered`, or a subscription cycling
  `trial → active → past_due → canceled`). This is the **State** pattern:
  each state's allowed transitions and behavior live in one place, so
  nothing becomes a switch statement covering every state combination.
  `manager.ts` calls into `state-machine.ts` to ask "is this transition
  legal from the current state?" as one guard in its chain — it doesn't
  reimplement the transition logic itself.
  **Trigger:** add `state-machine.ts` the moment a resource has more than
  one meaningful lifecycle state with transition rules between them. A
  resource that's just created/read/updated/deleted with no lifecycle
  (e.g. a `tags` or `preferences` feature) never needs this file —
  `manager.ts`'s guard chain alone is enough.
* **adapters/** → **Adapter**: wrap a third-party SDK or external API (payment gateway, email provider, etc.) behind the interface `service.ts` already expects, so swapping providers never touches business logic.
* **strategies/** → **Strategy**: an interchangeable algorithm, selected or injected at construction time instead of hardcoded.
* **factories/** → **Factory Method**: centralizes "which concrete class do I instantiate" decisions (which adapter, which strategy, which exception), so callers depend only on the returned interface, not the concrete type.
* **events/** → **Observer**: subscribers register against a subject; `service.ts` fires an event without needing to know who's listening.
* **commands/** → **Command**: wraps a write action as an object with `execute()` / `undo()`, so it can be queued, logged, retried, or reversed.
  Since `repository.ts` writes are bulk/statement updates by default (see
  `backend-architecture.md` → Layer responsibilities) and never hand back a tracked entity to diff against, `undo()`
  has nothing to reverse to unless something captured the "before" state
  first. A command that needs `undo()` must read (detached) and store the
  prior values itself, as an explicit step in `execute()`, before issuing
  the update — the repository will not do this for it. A command with no
  meaningful `undo()` (most of them) skips this and just calls the bulk
  update directly.
* **builders/** → **Builder**: step-by-step assembly of complex queries or DTOs, instead of one large call site.

## Patterns that live outside the feature folder

* **Singleton** → `app/core/db.ts` and `app/core/config.ts`. One connection pool and one config instance, globally accessible — this is app-wide, not per-feature, so it doesn't belong inside `app/api/<feature_name>/`.
* **Template Method** → `app/core/base-repository.ts` and `app/core/base-service.ts` fix the skeleton (e.g. validate → authorize → execute → respond); each feature's `repository.ts` / `service.ts` overrides just the feature-specific steps.
* **Facade** → doesn't need its own file; `service.ts` already plays this role over the repository/adapters/strategies, and `manager.ts` plays it over `service.ts` + guards.

## SOLID principles

* **S (Single Responsibility)** → each file/class has one reason to change; route handles HTTP, service handles logic, repository handles data, manager handles guards, state-machine handles lifecycle transitions. Patterns reinforce this by giving cross-cutting concerns their own file (adapters, strategies, decorators) instead of piling them into an existing layer.
* **O (Open/Closed)** → extend behavior via new classes or handlers, not by modifying existing ones. This is exactly what Strategy, Factory Method, Chain of Responsibility, and Decorator buy you: a new payment provider, guard, or middleware is a new file, not an edited one.
* **L (Liskov Substitution)** → subtypes (custom exceptions, adapters, strategies) must be substitutable for their base types without breaking behavior. Every exception in `exceptions/` extends a shared base exception; every adapter in `adapters/` implements the same interface the service expects.
* **I (Interface Segregation)** → keep interfaces/contracts small and focused; no class should be forced to implement methods it doesn't use. Adapters and strategies should expose only the methods `service.ts` actually calls.
* **D (Dependency Inversion)** → depend on abstractions, not concretions; inject repositories, adapters, and strategies rather than instantiating them directly inside a class. `service.ts` and `manager.ts` receive their dependencies via constructor/factory, never `new` them inline.
