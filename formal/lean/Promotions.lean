/-
  Formal specification and proofs for @agent-hud/provider promotion window
  interval arithmetic, scoping/narrowing rules, source precedence, and
  grouped run-end chaining.

  Mirrors:
    - packages/provider/src/promotions/clock.ts
    - packages/provider/src/promotions.ts
-/

namespace AgentHud.Promotions

/-- Minutes past midnight for an "HH:MM" wall-clock time. -/
def ValidClock (m : Nat) : Prop := m < 1440

/-- End minute on a day timeline starting at day 0:
    an end at or before start crosses midnight into the next day (including 24h windows). -/
def windowEndMinute (startMin endMin : Nat) : Nat :=
  if endMin > startMin then endMin else endMin + 1440

/-- Every valid wall-clock window spans a strictly positive interval. -/
theorem windowEndMinute_gt_start (startMin endMin : Nat)
    (hStart : ValidClock startMin) :
    startMin < windowEndMinute startMin endMin := by
  unfold windowEndMinute ValidClock at *
  split <;> omega

/-- Every valid wall-clock window lasts at most 24 hours (1440 minutes). -/
theorem windowDuration_le_day (startMin endMin : Nat)
    (hStart : ValidClock startMin) (hEnd : ValidClock endMin) :
    windowEndMinute startMin endMin - startMin ≤ 1440 := by
  unfold windowEndMinute ValidClock at *
  split <;> omega

/-- A 24-hour window (start = end) spans exactly 1440 minutes. -/
theorem fullDay_duration (m : Nat) :
    windowEndMinute m m - m = 1440 := by
  unfold windowEndMinute
  simp

/-- Absolute occurrence interval [startsAt, endsAt) in epoch seconds. -/
structure Occurrence where
  id : String
  startsAt : Int
  endsAt : Int
  deriving Repr, DecidableEq

/-- Exact match to runEnd's ascending single-pass chaining in clock.ts. -/
def chainStep (endAt : Int) (occ : Occurrence) : Int :=
  if occ.startsAt ≤ endAt ∧ occ.endsAt > endAt then occ.endsAt else endAt

def chainOccurrences (occurrences : List Occurrence) (initialEnd : Int) : Int :=
  occurrences.foldl chainStep initialEnd

theorem chainStep_mono (endAt : Int) (occ : Occurrence) :
    endAt ≤ chainStep endAt occ := by
  unfold chainStep
  split <;> omega

theorem chainOccurrences_mono (occurrences : List Occurrence) (initialEnd : Int) :
    initialEnd ≤ chainOccurrences occurrences initialEnd := by
  induction occurrences generalizing initialEnd with
  | nil => simp [chainOccurrences]
  | cons occ rest ih =>
    simp only [chainOccurrences, List.foldl_cons]
    exact Int.le_trans (chainStep_mono initialEnd occ) (ih (chainStep initialEnd occ))

/-- An occurrence disjoint from the current end never changes the run end. -/
theorem chainStep_gap_invariant (endAt : Int) (occ : Occurrence)
    (hGap : occ.startsAt > endAt) :
    chainStep endAt occ = endAt := by
  unfold chainStep
  have hNot : ¬ (occ.startsAt ≤ endAt ∧ occ.endsAt > endAt) := by omega
  simp [hNot]

/-- An occurrence already covered by the current end never shrinks or changes it. -/
theorem chainStep_covered_invariant (endAt : Int) (occ : Occurrence)
    (hCovered : occ.endsAt ≤ endAt) :
    chainStep endAt occ = endAt := by
  unfold chainStep
  have hNot : ¬ (occ.startsAt ≤ endAt ∧ occ.endsAt > endAt) := by omega
  simp [hNot]

/-- A touching occurrence extends the run end to its own end. -/
theorem chainStep_touching_extends (endAt : Int) (occ : Occurrence)
    (hStart : occ.startsAt ≤ endAt) (hEnd : occ.endsAt > endAt) :
    chainStep endAt occ = occ.endsAt := by
  unfold chainStep
  simp [hStart, hEnd]

/-- Adding a run extension step preserves monotonicity across multi-window groups. -/
def extendGroupFuel (steps : Nat) (nextEnd : Int → Option Int) (endAt : Int) : Option Int :=
  match steps with
  | 0 => some endAt
  | n + 1 =>
    match nextEnd endAt with
    | none => none
    | some next =>
      if next ≤ endAt then some endAt
      else extendGroupFuel n nextEnd next

theorem extendGroupFuel_unbounded_none (n : Nat) (nextEnd : Int → Option Int) (endAt : Int)
    (hUnbounded : nextEnd endAt = none) :
    extendGroupFuel (n + 1) nextEnd endAt = none := by
  simp [extendGroupFuel, hUnbounded]

theorem extendGroupFuel_ge_initial (steps : Nat) (nextEnd : Int → Option Int) (endAt result : Int)
    (hRes : extendGroupFuel steps nextEnd endAt = some result) :
    endAt ≤ result := by
  induction steps generalizing endAt with
  | zero =>
    simp [extendGroupFuel] at hRes
    omega
  | succ n ih =>
    simp only [extendGroupFuel] at hRes
    cases hNext : nextEnd endAt with
    | none => simp [hNext] at hRes
    | some next =>
      simp only [hNext] at hRes
      split at hRes
      · simp at hRes; omega
      · have hStep : endAt ≤ next := by omega
        exact Int.le_trans hStep (ih next hRes)

/-- Window scoping rules mirroring normalized inputs to resolvePromotion in promotions.ts.
    Preconditions: endpoints have been normalized via endpointHost() and trimmed;
    models are trimmed non-empty strings (normalizeWindow strips empty patterns).
    Source-level `shared: false` and `enabled: false` (switchedOffIds) are mapped into
    `mergeSources`'s `disabled` list before calling resolvePromotion. -/
structure ScopeWindow where
  id : String
  platforms : List String
  endpoints : List String
  models : List String
  deriving Repr, DecidableEq

structure Query where
  platform : Option String
  endpoint : Option String
  model : Option String
  deriving Repr, DecidableEq

def matchesPlatform (allowed : List String) (platform : Option String) : Bool :=
  match allowed, platform with
  | [], _ => true
  | _, none => true
  | _, some "" => true
  | list, some p => list.contains p

def matchesEndpoint (allowed : List String) (endpoint : Option String) : Bool :=
  match allowed, endpoint with
  | [], _ => true
  | _, none => false
  | list, some e => e != "" && list.contains e

def matchesModel (allowed : List String) (model : Option String) : Bool :=
  match allowed, model with
  | [], _ => true
  | _, none => false
  | list, some m =>
    m != "" && list.any (fun pattern =>
      pattern != "" && (m.toLower.splitOn pattern.toLower).length > 1)

def matchesScope (w : ScopeWindow) (q : Query) : Bool :=
  matchesPlatform w.platforms q.platform &&
  matchesEndpoint w.endpoints q.endpoint &&
  matchesModel w.models q.model

/-- Unstated endpoint never matches an endpoint-scoped window. -/
theorem missing_endpoint_hides_scoped (w : ScopeWindow) (q : Query)
    (hScoped : w.endpoints ≠ []) (hMissing : q.endpoint = none) :
    matchesScope w q = false := by
  unfold matchesScope matchesEndpoint
  cases hE : w.endpoints with
  | nil => exact absurd hE hScoped
  | cons _ _ => simp [hMissing]

/-- Empty endpoint string never matches an endpoint-scoped window. -/
theorem empty_endpoint_hides_scoped (w : ScopeWindow) (q : Query)
    (hScoped : w.endpoints ≠ []) (hEmpty : q.endpoint = some "") :
    matchesScope w q = false := by
  unfold matchesScope matchesEndpoint
  cases hE : w.endpoints with
  | nil => exact absurd hE hScoped
  | cons _ _ => simp [hEmpty]

/-- Unstated model never matches a model-scoped window. -/
theorem missing_model_hides_scoped (w : ScopeWindow) (q : Query)
    (hScoped : w.models ≠ []) (hMissing : q.model = none) :
    matchesScope w q = false := by
  unfold matchesScope matchesModel
  cases hM : w.models with
  | nil => exact absurd hM hScoped
  | cons _ _ => simp [hMissing]

/-- Empty model string never matches a model-scoped window. -/
theorem empty_model_hides_scoped (w : ScopeWindow) (q : Query)
    (hScoped : w.models ≠ []) (hEmpty : q.model = some "") :
    matchesScope w q = false := by
  unfold matchesScope matchesModel
  cases hM : w.models with
  | nil => exact absurd hM hScoped
  | cons _ _ => simp [hEmpty]

/-- Source merging & shadowing mirroring promotionSources in promotions.ts. -/
def mergeSources (localWins sharedWins : List ScopeWindow) (disabled : List String) :
    List ScopeWindow :=
  let localIds := localWins.map (·.id)
  localWins ++ sharedWins.filter (fun w => !disabled.contains w.id && !localIds.contains w.id)

/-- Disabled shared windows never survive source merging unless re-declared locally. -/
theorem disabled_shared_excluded (localWins sharedWins : List ScopeWindow)
    (disabled : List String) (w : ScopeWindow)
    (hDis : disabled.contains w.id = true)
    (hNotLocal : w ∉ localWins) :
    w ∉ mergeSources localWins sharedWins disabled := by
  unfold mergeSources
  have hMem : w.id ∈ disabled := List.contains_iff_mem.mp hDis
  simp [hNotLocal, hMem]

/-- A shared window whose id is declared locally is shadowed and never included. -/
theorem local_shadows_shared_id (localWins sharedWins : List ScopeWindow)
    (disabled : List String) (sw : ScopeWindow)
    (hShadowed : (localWins.map (·.id)).contains sw.id = true) :
    sw ∉ sharedWins.filter (fun w => !disabled.contains w.id && !(localWins.map (·.id)).contains w.id) := by
  intro hIn
  simp only [List.mem_filter, Bool.and_eq_true, Bool.not_eq_true'] at hIn
  have hFalse : (localWins.map (·.id)).contains sw.id = false := hIn.2.2
  rw [hShadowed] at hFalse
  cases hFalse

/-- Priority between active and pending candidates mirroring resolvePromotion. -/
inductive Resolution where
  | active (id : String)
  | pending (id : String) (startsAt : Int)
  | none
  deriving Repr, DecidableEq

def resolveCandidate (now : Int) (occ : Occurrence) (current : Resolution) : Resolution :=
  match current with
  | .active id => .active id
  | .pending pid pstart =>
    if occ.startsAt ≤ now ∧ now < occ.endsAt then .active occ.id
    else if occ.startsAt > now ∧ occ.startsAt < pstart then .pending occ.id occ.startsAt
    else .pending pid pstart
  | .none =>
    if occ.startsAt ≤ now ∧ now < occ.endsAt then .active occ.id
    else if occ.startsAt > now then .pending occ.id occ.startsAt
    else .none

def resolveList (now : Int) (occurrences : List Occurrence) : Resolution :=
  occurrences.foldl (fun acc occ => resolveCandidate now occ acc) .none

/-- Once an active window is found, no later window (active or pending) overrides it. -/
theorem active_is_sticky (now : Int) (occurrences : List Occurrence) (id : String) :
    occurrences.foldl (fun acc occ => resolveCandidate now occ acc) (.active id) = .active id := by
  induction occurrences with
  | nil => rfl
  | cons occ rest ih =>
    simp only [List.foldl_cons, resolveCandidate]
    exact ih

/-- An active window always wins over any earlier pending window. -/
theorem active_beats_pending (now : Int) (occ : Occurrence) (pid : String) (pstart : Int)
    (hActive : occ.startsAt ≤ now ∧ now < occ.endsAt) :
    resolveCandidate now occ (.pending pid pstart) = .active occ.id := by
  simp [resolveCandidate, hActive]

/-- A window that is open at `now` guarantees `resolveList` returns an active result. -/
theorem exists_active_yields_active (now : Int) (occurrences : List Occurrence)
    (occ : Occurrence) (hMem : occ ∈ occurrences)
    (hActive : occ.startsAt ≤ now ∧ now < occ.endsAt) :
    ∃ id, resolveList now occurrences = .active id := by
  unfold resolveList
  suffices h : ∀ (acc : Resolution),
      (∃ id, occurrences.foldl (fun a o => resolveCandidate now o a) acc = .active id) by
    exact h .none
  intro acc
  induction occurrences generalizing acc with
  | nil => cases hMem
  | cons hd tl ih =>
    simp only [List.foldl_cons]
    cases List.mem_cons.mp hMem with
    | inl hEq =>
      subst hEq
      cases acc with
      | active aid =>
        exact ⟨aid, active_is_sticky now tl aid⟩
      | pending pid pstart =>
        rw [active_beats_pending now occ pid pstart hActive]
        exact ⟨occ.id, active_is_sticky now tl occ.id⟩
      | none =>
        have hStep : resolveCandidate now occ .none = .active occ.id := by
          simp [resolveCandidate, hActive]
        rw [hStep]
        exact ⟨occ.id, active_is_sticky now tl occ.id⟩
    | inr hTail =>
      exact ih hTail (resolveCandidate now hd acc)

end AgentHud.Promotions
