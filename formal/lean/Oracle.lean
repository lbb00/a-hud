/-
  Differential test oracle executing the exact verified Lean 4 definitions
  from Promotions.lean and Lifecycle.lean against flat line-protocol queries
  generated from formal/vectors.json.

  Protocol (one query per stdin line, fields separated by '|'):
    WIN_END|startMin|endMin
    CHAIN|initialEnd|id,start,end;...
    SCOPE|platforms|endpoints|models|platform|endpoint|model
    RESOLVE|now|id,start,end;...
    MERGE|local|shared|disabled
    FOLD|kind,needsInput,bg,toolId,toolRun,agentId,agentRun;...

  Malformed inputs fail strictly with a non-zero exit code; no silent fallbacks.
-/
import Promotions
import Lifecycle

open AgentHud.Promotions
open AgentHud.Lifecycle

private def splitCsv (s : String) : List String :=
  if s.isEmpty then [] else s.splitOn ","

private def parseOpt (s : String) : Option String :=
  if s == "-" then none else some s

private def parseBool (s : String) : Except String Bool :=
  match s with
  | "1" | "true" => .ok true
  | "0" | "false" => .ok false
  | _ => .error s!"invalid bool: {s}"

private def parseInt (s : String) : Except String Int :=
  match s.toInt? with
  | some n => .ok n
  | none => .error s!"invalid int: {s}"

private def parseNat (s : String) : Except String Nat :=
  match s.toNat? with
  | some n => .ok n
  | none => .error s!"invalid nat: {s}"

private def parseOcc (s : String) : Except String Occurrence := do
  match s.splitOn "," with
  | [id, st, en] =>
    if id.isEmpty then
      .error "empty occurrence id"
    else
      .ok { id := id, startsAt := ← parseInt st, endsAt := ← parseInt en }
  | _ => .error s!"invalid occurrence: {s}"

private def parseOccs (s : String) : Except String (List Occurrence) := do
  if s.isEmpty then .ok []
  else (s.splitOn ";").mapM parseOcc

private def parseEventKind (s : String) : Except String EventKind :=
  match s with
  | "sessionStart" => .ok .sessionStart
  | "userPromptSubmit" => .ok .userPromptSubmit
  | "preToolUse" => .ok .preToolUse
  | "postToolUse" => .ok .postToolUse
  | "postToolUseFailure" => .ok .postToolUseFailure
  | "subagentStop" => .ok .subagentStop
  | "preInvocation" => .ok .preInvocation
  | "postInvocation" => .ok .postInvocation
  | "stop" => .ok .stop
  | "sessionEnd" => .ok .sessionEnd
  | "other" => .ok .other
  | _ => .error s!"unknown event kind: {s}"

private def parseEvent (s : String) : Except String HookEvent := do
  match s.splitOn "," with
  | [kind, ni, bg, tid, tr, aid, ar] =>
    let k ← parseEventKind kind
    let needsInput ← parseBool ni
    let bgRunning ← parseBool bg
    let tool ← if tid == "-" then .ok none else do .ok (some (tid, ← parseBool tr))
    let agent ← if aid == "-" then .ok none else do .ok (some (aid, ← parseBool ar))
    .ok {
      kind := k
      needsInput := needsInput
      backgroundTasksRunning := bgRunning
      tool := tool
      agent := agent
    }
  | _ => .error s!"invalid event: {s}"

private def statusStr : Status → String
  | .idle => "idle"
  | .working => "working"
  | .waiting => "waiting"

private def resolutionStr : Resolution → String
  | .active id => s!"active:{id}"
  | .pending id st => s!"pending:{id}:{st}"
  | .none => "none"

private def handleLine (line : String) : Except String String := do
  match line.splitOn "|" with
  | ["WIN_END", st, en] =>
    .ok (toString (windowEndMinute (← parseNat st) (← parseNat en)))
  | ["CHAIN", init, occs] =>
    .ok (toString (chainOccurrences (← parseOccs occs) (← parseInt init)))
  | ["SCOPE", ps, es, ms, p, e, m] =>
    let w : ScopeWindow := {
      id := "w"
      platforms := splitCsv ps
      endpoints := splitCsv es
      models := splitCsv ms
    }
    let q : Query := {
      platform := parseOpt p
      endpoint := parseOpt e
      model := parseOpt m
    }
    .ok (if matchesScope w q then "true" else "false")
  | ["RESOLVE", now, occs] =>
    .ok (resolutionStr (resolveList (← parseInt now) (← parseOccs occs)))
  | ["MERGE", loc, sh, dis] =>
    let mk (id : String) : ScopeWindow := { id := id, platforms := [], endpoints := [], models := [] }
    let merged := mergeSources ((splitCsv loc).map mk) ((splitCsv sh).map mk) (splitCsv dis)
    .ok (String.intercalate "," (merged.map (·.id)))
  | ["FOLD", evs] =>
    let parsed ← if evs.isEmpty then .ok [] else (evs.splitOn ";").mapM parseEvent
    let acc := foldAcc parsed
    let st := finalizeStatus acc
    let rt := (acc.tools.filter (toolIsVisibleRunning acc)).map (·.id)
    let ra := (acc.agents.filter (agentIsVisibleRunning acc)).map (·.id)
    .ok s!"{statusStr st}|{String.intercalate "," rt}|{String.intercalate "," ra}"
  | _ => .error s!"invalid query: {line}"

def main : IO Unit := do
  let stdin ← IO.getStdin
  let content ← stdin.readToEnd
  let normalized := content.replace "\r" ""
  let lines := (normalized.splitOn "\n").filter (fun l => !l.isEmpty)
  for line in lines do
    match handleLine line with
    | .ok out => IO.println out
    | .error err => throw (IO.userError s!"oracle error: {err}")
