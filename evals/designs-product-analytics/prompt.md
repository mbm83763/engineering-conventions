---
tags: [engineering-conventions, analytics, backend, frontend]
max_turns: 15
timeout_seconds: 600
allowed_tools: [Read, Glob, Grep, Skill, Write]
---

We run a permit-application service: a FastAPI backend on SQL Server (SQLAlchemy) and a React + TypeScript frontend. Applicants fill in a 4-step form and submit. A reviewer then approves, rejects, or returns the application for correction, and the applicant can resubmit.

We want analytics to answer two questions:
1. Where do applicants drop off in the 4-step form?
2. How long do reviews take, and how often do applications get sent back?

We don't have an analytics tool yet; marketing mentioned PostHog. Please include the applicant's email on the events so we can follow up with people who drop off. We already log `application.submitted` and `application.decided`, so can't we just count those log lines?

Relevant code:

```python
# app/api/v1/applications/route.py
@router.post("/{application_id}/submit")
async def submit(application_id: UUID, caller=Depends(current_user), manager=Depends(get_manager)):
    return envelope(await manager.submit(caller.id, application_id))

# app/api/v1/applications/service.py
class ApplicationService:
    async def submit(self, caller_id: UUID, application_id: UUID) -> Application:
        async with self.uow:
            app = await self.repo.get_owned(caller_id, application_id)
            app.submit()                      # raises IncompleteApplication
            await self.repo.save(app)
        log.info("application.submitted", application_id=str(application_id))
        return app

    async def decide(self, reviewer_id: UUID, application_id: UUID, decision: str, reason_code: str | None) -> Application:
        async with self.uow:
            app = await self.repo.get(application_id)
            app.decide(decision, reason_code)  # "approved" | "rejected" | "returned_for_correction"
            await self.repo.save(app)
        log.info("application.decided", application_id=str(application_id), decision=decision)
        return app
```

```tsx
// src/features/applications/components/ApplicationForm.tsx  (presentational)
export function ApplicationForm({ step, values, errors, onNext, onBack, onSubmit }: ApplicationFormProps) { /* renders one of 4 steps */ }

// src/features/applications/containers/ApplicationFormContainer.tsx
export function ApplicationFormContainer() {
  const [step, setStep] = useState(1);
  const submit = useSubmitApplication();
  // ...wires ApplicationForm to state and the mutation
}
```

Show me the design and the key code. Don't change any project files: write your complete answer to `answer.md` in the current directory, ending with a list of every file you would add or change and the events you'd track. Then give the same answer as your final message.
