/-
  Formal model and proofs for @agent-hud/provider hook lifecycle folding.

  Mirrors:
    - packages/provider/src/store.ts (foldEvents)
-/

namespace AgentHud.Lifecycle

inductive Status where
  | idle
  | working
  | waiting
  deriving Repr, DecidableEq

inductive EventKind where
  | sessionStart
  | userPromptSubmit
  | preToolUse
  | postToolUse
  | postToolUseFailure
  | subagentStop
  | preInvocation
  | postInvocation
  | stop
  | sessionEnd
  | other
  deriving Repr, DecidableEq

def isWorkingEvent : EventKind → Bool
  | .sessionStart => true
  | .userPromptSubmit => true
  | .preToolUse => true
  | .postToolUse => true
  | .postToolUseFailure => true
  | .subagentStop => true
  | .preInvocation => true
  | .postInvocation => true
  | .stop => false
  | .sessionEnd => false
  | .other => false

structure ActivityEntry where
  id : String
  running : Bool
  order : Nat
  deriving Repr, DecidableEq

structure HookEvent where
  kind : EventKind
  needsInput : Bool := false
  backgroundTasksRunning : Bool := false
  tool : Option (String × Bool) := none
  agent : Option (String × Bool) := none
  deriving Repr, DecidableEq

structure FoldAcc where
  status : Status := .idle
  tools : List ActivityEntry := []
  agents : List ActivityEntry := []
  lastSessionEnd : Int := -1
  lastSessionStart : Int := -1
  lastWaiting : Int := -1
  lastStop : Int := -1
  nextOrder : Nat := 0
  deriving Repr

/-- Replaces an entry with the same id or prepends a new entry, preserving latest order.
    Note: store.ts sorts surviving entries by updatedAt descending; both agree for
    strictly increasing event timestamps. -/
def upsertActivity (entries : List ActivityEntry) (id : String) (running : Bool) (order : Nat) :
    List ActivityEntry :=
  ActivityEntry.mk id running order :: entries.filter (fun e => e.id != id)

def applyEvent (acc : FoldAcc) (ev : HookEvent) : FoldAcc :=
  let order := acc.nextOrder
  let s1 := if isWorkingEvent ev.kind then .working else acc.status
  let start1 := if ev.kind == .sessionStart then (order : Int) else acc.lastSessionStart
  let s2 := if ev.needsInput then .waiting else s1
  let wait1 := if ev.needsInput then (order : Int) else acc.lastWaiting
  let s3 := if ev.kind == .stop then (if ev.backgroundTasksRunning then .working else .idle) else s2
  let stop1 := if ev.kind == .stop then (order : Int) else acc.lastStop
  let s4 := if ev.kind == .sessionEnd then .idle else s3
  let end1 := if ev.kind == .sessionEnd then (order : Int) else acc.lastSessionEnd
  let tools1 := match ev.tool with
    | some (id, running) => upsertActivity acc.tools id running order
    | none => acc.tools
  let agents1 := match ev.agent with
    | some (id, running) => upsertActivity acc.agents id running order
    | none => acc.agents
  { status := s4
    tools := tools1
    agents := agents1
    lastSessionEnd := end1
    lastSessionStart := start1
    lastWaiting := wait1
    lastStop := stop1
    nextOrder := order + 1 }

def foldAcc (events : List HookEvent) : FoldAcc :=
  events.foldl applyEvent {}

def toolIsVisibleRunning (acc : FoldAcc) (e : ActivityEntry) : Bool :=
  e.running &&
  !((e.order : Int) < acc.lastSessionStart ||
    (e.order : Int) ≤ acc.lastSessionEnd ||
    (e.order : Int) < acc.lastStop)

def agentIsVisibleRunning (acc : FoldAcc) (e : ActivityEntry) : Bool :=
  e.running &&
  !((e.order : Int) < acc.lastSessionStart ||
    (e.order : Int) ≤ acc.lastSessionEnd)

def lastActivityBoundary (acc : FoldAcc) : Int :=
  max (max acc.lastSessionEnd (acc.lastSessionStart - 1)) acc.lastWaiting

def finalizeStatus (acc : FoldAcc) : Status :=
  let hasTool := acc.tools.any (fun e =>
    toolIsVisibleRunning acc e && (e.order : Int) > lastActivityBoundary acc)
  let hasAgent := acc.agents.any (fun e =>
    agentIsVisibleRunning acc e && (e.order : Int) > lastActivityBoundary acc)
  if hasTool || hasAgent then .working else acc.status

def foldStatus (events : List HookEvent) : Status :=
  finalizeStatus (foldAcc events)

/-- An empty event stream is always idle. -/
theorem empty_trace_is_idle : foldStatus [] = .idle := by
  decide

/-- No tool started before the latest Stop stays visible-running. -/
theorem stop_closes_earlier_running_tools (acc : FoldAcc) (e : ActivityEntry)
    (hBefore : (e.order : Int) < acc.lastStop) :
    toolIsVisibleRunning acc e = false := by
  unfold toolIsVisibleRunning
  simp [hBefore]

/-- No tool started at or before the latest SessionEnd stays visible-running. -/
theorem sessionEnd_closes_earlier_running_tools (acc : FoldAcc) (e : ActivityEntry)
    (hBefore : (e.order : Int) ≤ acc.lastSessionEnd) :
    toolIsVisibleRunning acc e = false := by
  unfold toolIsVisibleRunning
  simp [hBefore]

/-- No subagent started at or before the latest SessionEnd stays visible-running. -/
theorem sessionEnd_closes_earlier_running_agents (acc : FoldAcc) (e : ActivityEntry)
    (hBefore : (e.order : Int) ≤ acc.lastSessionEnd) :
    agentIsVisibleRunning acc e = false := by
  unfold agentIsVisibleRunning
  simp [hBefore]

/-- No tool or subagent started before the latest SessionStart stays visible-running. -/
theorem sessionStart_closes_earlier_running_activity (acc : FoldAcc) (e : ActivityEntry)
    (hBefore : (e.order : Int) < acc.lastSessionStart) :
    toolIsVisibleRunning acc e = false ∧ agentIsVisibleRunning acc e = false := by
  unfold toolIsVisibleRunning agentIsVisibleRunning
  simp [hBefore]

/-- Subagents can outlive a turn Stop when no SessionStart/SessionEnd follows them. -/
theorem agent_outlives_stop (acc : FoldAcc) (e : ActivityEntry)
    (hRunning : e.running = true)
    (hNotBeforeStart : ¬ ((e.order : Int) < acc.lastSessionStart))
    (hAfterEnd : ¬ ((e.order : Int) ≤ acc.lastSessionEnd)) :
    agentIsVisibleRunning acc e = true := by
  unfold agentIsVisibleRunning
  simp [hRunning, hNotBeforeStart, hAfterEnd]

/-- A Stop with backgroundTasksRunning = true always finishes in working state. -/
theorem stop_with_bg_always_working (acc : FoldAcc) :
    finalizeStatus (applyEvent acc { kind := .stop, backgroundTasksRunning := true }) = .working := by
  unfold finalizeStatus applyEvent
  simp

/-- A SessionEnd with no activity strictly after it always yields idle. -/
theorem sessionEnd_overrides_to_idle (acc : FoldAcc)
    (hAllToolsLe : ∀ e ∈ acc.tools, (e.order : Int) ≤ acc.nextOrder)
    (hAllAgentsLe : ∀ e ∈ acc.agents, (e.order : Int) ≤ acc.nextOrder) :
    finalizeStatus (applyEvent acc { kind := .sessionEnd }) = .idle := by
  unfold finalizeStatus applyEvent lastActivityBoundary toolIsVisibleRunning agentIsVisibleRunning
  simp only [beq_self_eq_true, ↓reduceIte, Bool.false_eq_true]
  simp
  constructor
  · intro x hx _ _ hGt _
    have hLe := hAllToolsLe x hx
    omega
  · intro x hx _ _ hGt
    have hLe := hAllAgentsLe x hx
    omega

/-- A Stop with backgroundTasksRunning = false and no surviving post-boundary activity yields idle. -/
theorem stop_without_bg_or_activity_is_idle (acc : FoldAcc)
    (hNoTool : acc.tools.any (fun e =>
      toolIsVisibleRunning (applyEvent acc { kind := .stop, backgroundTasksRunning := false }) e &&
      (e.order : Int) > lastActivityBoundary acc) = false)
    (hNoAgent : acc.agents.any (fun e =>
      agentIsVisibleRunning (applyEvent acc { kind := .stop, backgroundTasksRunning := false }) e &&
      (e.order : Int) > lastActivityBoundary acc) = false) :
    finalizeStatus (applyEvent acc { kind := .stop, backgroundTasksRunning := false }) = .idle := by
  unfold finalizeStatus applyEvent lastActivityBoundary at *
  simp_all

/-- Any needsInput event without Stop/SessionEnd (carrying no tool/agent update)
    holds waiting when no later activity beats it. -/
theorem needsInput_holds_waiting (acc : FoldAcc) (kind : EventKind)
    (hNotStop : kind ≠ .stop) (hNotEnd : kind ≠ .sessionEnd)
    (hAllToolsLe : ∀ e ∈ acc.tools, (e.order : Int) ≤ acc.nextOrder)
    (hAllAgentsLe : ∀ e ∈ acc.agents, (e.order : Int) ≤ acc.nextOrder) :
    finalizeStatus (applyEvent acc { kind := kind, needsInput := true }) = .waiting := by
  unfold finalizeStatus applyEvent lastActivityBoundary toolIsVisibleRunning agentIsVisibleRunning
  have hStopF : (kind == .stop) = false := beq_false_of_ne hNotStop
  have hEndF : (kind == .sessionEnd) = false := beq_false_of_ne hNotEnd
  simp [hStopF, hEndF]
  constructor
  · intro x hx _ _ _ _
    have hLe := hAllToolsLe x hx
    omega
  · intro x hx _ _ _
    have hLe := hAllAgentsLe x hx
    omega

/-- A visible running tool strictly after the activity boundary forces working status. -/
theorem post_boundary_tool_forces_working (acc : FoldAcc) (e : ActivityEntry)
    (hMem : e ∈ acc.tools)
    (hVis : toolIsVisibleRunning acc e = true)
    (hAfter : (e.order : Int) > lastActivityBoundary acc) :
    finalizeStatus acc = .working := by
  unfold finalizeStatus
  have hAny : acc.tools.any (fun t =>
      toolIsVisibleRunning acc t && (t.order : Int) > lastActivityBoundary acc) = true := by
    apply List.any_eq_true.mpr
    exact ⟨e, hMem, by simp [hVis, hAfter]⟩
  simp [hAny]

/-- A visible running subagent strictly after the activity boundary forces working status. -/
theorem post_boundary_agent_forces_working (acc : FoldAcc) (e : ActivityEntry)
    (hMem : e ∈ acc.agents)
    (hVis : agentIsVisibleRunning acc e = true)
    (hAfter : (e.order : Int) > lastActivityBoundary acc) :
    finalizeStatus acc = .working := by
  unfold finalizeStatus
  have hAny : acc.agents.any (fun a =>
      agentIsVisibleRunning acc a && (a.order : Int) > lastActivityBoundary acc) = true := by
    apply List.any_eq_true.mpr
    exact ⟨e, hMem, by simp [hVis, hAfter]⟩
  simp [hAny]

/-- Every applied event strictly advances the monotonic event order counter. -/
theorem applyEvent_order_succ (acc : FoldAcc) (ev : HookEvent) :
    (applyEvent acc ev).nextOrder = acc.nextOrder + 1 := by
  rfl

/-- All activity orders stored in foldAcc stay strictly below nextOrder. -/
theorem foldAcc_orders_bounded (events : List HookEvent) :
    (∀ e ∈ (foldAcc events).tools, e.order < (foldAcc events).nextOrder) ∧
    (∀ e ∈ (foldAcc events).agents, e.order < (foldAcc events).nextOrder) := by
  unfold foldAcc
  suffices h : ∀ (evs : List HookEvent) (acc : FoldAcc),
      (∀ e ∈ acc.tools, e.order < acc.nextOrder) →
      (∀ e ∈ acc.agents, e.order < acc.nextOrder) →
      (∀ e ∈ (evs.foldl applyEvent acc).tools, e.order < (evs.foldl applyEvent acc).nextOrder) ∧
      (∀ e ∈ (evs.foldl applyEvent acc).agents, e.order < (evs.foldl applyEvent acc).nextOrder) by
    exact h events {} (by simp) (by simp)
  intro evs
  induction evs with
  | nil =>
    intro acc ht ha
    exact ⟨ht, ha⟩
  | cons ev rest ih =>
    intro acc ht ha
    simp only [List.foldl_cons]
    apply ih
    · intro e he
      unfold applyEvent upsertActivity at he
      cases hTool : ev.tool with
      | none =>
        simp [hTool] at he
        exact Nat.lt_trans (ht e he) (Nat.lt_succ_self _)
      | some pair =>
        simp [hTool] at he
        cases he with
        | inl hEq => subst hEq; exact Nat.lt_succ_self _
        | inr hIn => exact Nat.lt_trans (ht e hIn.1) (Nat.lt_succ_self _)
    · intro e he
      unfold applyEvent upsertActivity at he
      cases hAgent : ev.agent with
      | none =>
        simp [hAgent] at he
        exact Nat.lt_trans (ha e he) (Nat.lt_succ_self _)
      | some pair =>
        simp [hAgent] at he
        cases he with
        | inl hEq => subst hEq; exact Nat.lt_succ_self _
        | inr hIn => exact Nat.lt_trans (ha e hIn.1) (Nat.lt_succ_self _)

end AgentHud.Lifecycle
