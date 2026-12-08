------------------------------ MODULE ChangeFeed ------------------------------
(***************************************************************************)
(* The stored-USGS change feed and the browser client that follows it.     *)
(*                                                                         *)
(* Action            Code it models                                        *)
(* Collect           src/ingestion/usgs-pipeline.js  commitUsgsFeed        *)
(* Begin / Commit    src/ingestion/usgs-outbox.js    dispatchUsgsOutbox    *)
(* ExpireCurrent,    src/ingestion/usgs-retention.js cleanupUsgsRetention  *)
(*   ExpirePending,                                                        *)
(*   TrimLog                                                               *)
(* Snapshot          src/ingestion/usgs-read-model.js readStoredUsgs       *)
(* Poll              src/api/changes-response.js readUsgsChanges, plus the *)
(*                   client loop in src/app-controller.js (any change or   *)
(*                   409 reloads the /api/events snapshot)                 *)
(* Backup / Restore  docs/DURABLE_INGESTION_LOCAL.md restore runbook       *)
(*                                                                         *)
(* Values are the *material* projection of an event (severity band,        *)
(* verification upgrade, magnitude, epicenter). Collecting the same value  *)
(* again is an immaterial correction: it is recorded in lm_outbox already  *)
(* dispatched and never reaches the change log, so it is not modelled.     *)
(*                                                                         *)
(* golden/specs.lock.json pins the hashes of those files. Changing one     *)
(* means re-running TLC: npm run golden:relock -- change-feed              *)
(***************************************************************************)
EXTENDS Naturals, Sequences, FiniteSets

CONSTANTS
  Rec, Val, Absent, Disp, NoDisp,
  MaxId, MaxEpoch, MaxOutbox,
  DispatchLock,     \* TRUE: dispatch holds lm_change_feed_state FOR UPDATE (code as written)
  RotateOnRestore   \* TRUE: the restore runbook rotates the cursor epoch

VARIABLES
  cur,        \* lm_events_current: Rec -> Val \cup {Absent}
  outbox,     \* pending lm_outbox rows, in outbox_id order
  log,        \* committed lm_change_log rows: set of <<changeId, rec>>
  nextId,     \* change_id sequence (not transactional)
  high,       \* lm_change_feed_state.high_change_id
  floor,      \* lm_change_feed_state.floor_change_id
  epoch,      \* lm_change_feed_state.epoch
  fresh,      \* source of never-before-used epochs (randomUUID)
  dstate,     \* per-dispatcher transaction state
  lockHolder, \* holder of the feed-state row lock
  backup,     \* last database backup
  cview,      \* client: event values from its last snapshot
  cpos,       \* client: cursor position
  cepoch      \* client: cursor epoch

db == <<cur, outbox, log, nextId, high, floor, epoch>>
vars == <<cur, outbox, log, nextId, high, floor, epoch, fresh, dstate, lockHolder,
          backup, cview, cpos, cepoch>>

Idle == [phase |-> "idle", rec |-> Absent, id |-> 0, highSeen |-> 0]
Max(a, b) == IF a >= b THEN a ELSE b
Material(e) == e.prev # e.new
AllIdle == \A d \in Disp : dstate[d].phase = "idle"
LockFree == DispatchLock => lockHolder = NoDisp

Init ==
  /\ cur = [r \in Rec |-> Absent]
  /\ outbox = <<>>
  /\ log = {}
  /\ nextId = 1
  /\ high = 0
  /\ floor = 0
  /\ epoch = 0
  /\ fresh = 1
  /\ dstate = [d \in Disp |-> Idle]
  /\ lockHolder = NoDisp
  /\ backup = <<[r \in Rec |-> Absent], <<>>, {}, 1, 0, 0, 0>>
  /\ cview = [r \in Rec |-> Absent]
  /\ cpos = 0
  /\ cepoch = 0

----------------------------------------------------------------------------
(* Ingestion: one transaction updates the current event and queues an outbox *)
(* row. Withdrawing a record that is already absent writes nothing. An      *)
(* immaterial row is closed in the same transaction, so only material rows  *)
(* are ever pending.                                                        *)
Collect(r, v) ==
  /\ Len(outbox) < MaxOutbox
  /\ ~(v = Absent /\ cur[r] = Absent)
  /\ cur' = [cur EXCEPT ![r] = v]
  /\ outbox' = IF v # cur[r] THEN Append(outbox, [rec |-> r, prev |-> cur[r], new |-> v]) ELSE outbox
  /\ UNCHANGED <<log, nextId, high, floor, epoch, fresh, dstate, lockHolder, backup, cview, cpos, cepoch>>

(* Dispatch, first half: claim the oldest pending row (SKIP LOCKED), read     *)
(* high, and draw a change_id from the sequence if the change is material.   *)
Begin(d) ==
  /\ dstate[d].phase = "idle"
  /\ outbox # <<>>
  /\ LockFree
  /\ LET e == Head(outbox)
         id == IF Material(e) THEN nextId ELSE 0
     IN /\ id <= MaxId
        /\ outbox' = Tail(outbox)
        /\ dstate' = [dstate EXCEPT ![d] = [phase |-> "busy", rec |-> e.rec, id |-> id, highSeen |-> high]]
        /\ nextId' = IF id > 0 THEN nextId + 1 ELSE nextId
  /\ lockHolder' = IF DispatchLock THEN d ELSE lockHolder
  /\ UNCHANGED <<cur, log, high, floor, epoch, fresh, backup, cview, cpos, cepoch>>

(* Dispatch, second half: COMMIT makes the change row and the new high       *)
(* visible together. high = max(high read at Begin, own change_id).          *)
Commit(d) ==
  /\ dstate[d].phase = "busy"
  /\ log' = IF dstate[d].id > 0 THEN log \cup {<<dstate[d].id, dstate[d].rec>>} ELSE log
  /\ high' = Max(dstate[d].highSeen, dstate[d].id)
  /\ dstate' = [dstate EXCEPT ![d] = Idle]
  /\ lockHolder' = IF DispatchLock THEN NoDisp ELSE lockHolder
  /\ UNCHANGED <<cur, outbox, nextId, floor, epoch, fresh, backup, cview, cpos, cepoch>>

----------------------------------------------------------------------------
(* Retention holds the same feed-state lock as dispatch. Expiring a current  *)
(* event or a pending outbox row opens a gap, so it rotates the epoch.       *)
ExpireCurrent(r) ==
  /\ LockFree
  /\ cur[r] # Absent
  /\ fresh <= MaxEpoch
  /\ cur' = [cur EXCEPT ![r] = Absent]
  /\ outbox' = SelectSeq(outbox, LAMBDA e : e.rec # r)
  /\ epoch' = fresh
  /\ fresh' = fresh + 1
  /\ UNCHANGED <<log, nextId, high, floor, dstate, lockHolder, backup, cview, cpos, cepoch>>

ExpirePending(i) ==
  /\ LockFree
  /\ i \in 1..Len(outbox)
  /\ fresh <= MaxEpoch
  /\ outbox' = [j \in 1..(Len(outbox) - 1) |-> IF j < i THEN outbox[j] ELSE outbox[j + 1]]
  /\ epoch' = fresh
  /\ fresh' = fresh + 1
  /\ UNCHANGED <<cur, log, nextId, high, floor, dstate, lockHolder, backup, cview, cpos, cepoch>>

(* Deleting a committed prefix of the log raises the floor; older cursors    *)
(* then get 409 cursor-expired.                                              *)
TrimLog(k) ==
  /\ LockFree
  /\ k \in (floor + 1)..high
  /\ log' = {e \in log : e[1] > k}
  /\ floor' = k
  /\ UNCHANGED <<cur, outbox, nextId, high, epoch, fresh, dstate, lockHolder, backup, cview, cpos, cepoch>>

----------------------------------------------------------------------------
(* Operations: a consistent backup, and a restore of it.                     *)
Backup ==
  /\ AllIdle
  /\ backup' = db
  /\ UNCHANGED <<cur, outbox, log, nextId, high, floor, epoch, fresh, dstate, lockHolder, cview, cpos, cepoch>>

Restore ==
  /\ AllIdle
  /\ RotateOnRestore => fresh <= MaxEpoch
  /\ cur' = backup[1]
  /\ outbox' = backup[2]
  /\ log' = backup[3]
  /\ nextId' = backup[4]
  /\ high' = backup[5]
  /\ floor' = backup[6]
  /\ epoch' = IF RotateOnRestore THEN fresh ELSE backup[7]
  /\ fresh' = IF RotateOnRestore THEN fresh + 1 ELSE fresh
  /\ UNCHANGED <<dstate, lockHolder, backup, cview, cpos, cepoch>>

----------------------------------------------------------------------------
(* Client. A snapshot reads events, epoch and high in one REPEATABLE READ    *)
(* transaction, so it sees only committed state.                             *)
Snapshot ==
  /\ cview' = cur
  /\ cpos' = high
  /\ cepoch' = epoch
  /\ UNCHANGED <<cur, outbox, log, nextId, high, floor, epoch, fresh, dstate, lockHolder, backup>>

Stale409 == cepoch # epoch \/ cpos < floor \/ cpos > high

(* The contract-level consumer (docs/API_CONTRACTS.md /api/changes): on 409  *)
(* it reloads the snapshot; otherwise it reads the committed changes in      *)
(* (cursor, high], refreshes each changed event, and resumes from the last   *)
(* change id returned (nextCursor). The browser is stricter than this: it    *)
(* reloads the whole snapshot on any change. A guarantee that holds for this *)
(* follower also holds for the browser.                                      *)
Poll ==
  IF Stale409
  THEN Snapshot
  ELSE LET page == {e \in log : cpos < e[1] /\ e[1] <= high}
           ids == {e[1] : e \in page}
           recs == {e[2] : e \in page}
       IN /\ page # {}
          /\ cview' = [r \in Rec |-> IF r \in recs THEN cur[r] ELSE cview[r]]
          /\ cpos' = CHOOSE i \in ids : \A j \in ids : j <= i
          /\ UNCHANGED <<cur, outbox, log, nextId, high, floor, epoch, fresh, dstate, lockHolder, backup, cepoch>>

Next ==
  \/ \E r \in Rec, v \in Val \cup {Absent} : Collect(r, v)
  \/ \E d \in Disp : Begin(d) \/ Commit(d)
  \/ \E r \in Rec : ExpireCurrent(r)
  \/ \E i \in 1..MaxOutbox : ExpirePending(i)
  \/ \E k \in 1..MaxId : TrimLog(k)
  \/ Backup \/ Restore
  \/ Snapshot \/ Poll

Spec == Init /\ [][Next]_vars

----------------------------------------------------------------------------
(* Safety.                                                                   *)

TypeOK ==
  /\ cur \in [Rec -> Val \cup {Absent}]
  /\ nextId \in 1..(MaxId + 1)
  /\ high \in 0..MaxId
  /\ floor \in 0..MaxId
  /\ cpos \in 0..MaxId

(* The heart of the contract: while the client's cursor is accepted (same    *)
(* epoch, inside [floor, high]), every material difference between what the  *)
(* client shows and the database will still reach it as a change above its   *)
(* cursor: committed, in flight, or pending. Otherwise polling would go      *)
(* quiet while the client is wrong.                                          *)
NoSilentMiss ==
  (cepoch = epoch /\ floor <= cpos /\ cpos <= high) =>
    \A r \in Rec : cview[r] # cur[r] =>
      \/ \E e \in log : e[1] > cpos /\ e[2] = r
      \/ \E d \in Disp : dstate[d].phase = "busy" /\ dstate[d].rec = r /\ dstate[d].id > cpos
      \/ \E i \in 1..Len(outbox) : outbox[i].rec = r /\ Material(outbox[i])

(* Every visible change id lies above the floor and at or below high, and the *)
(* sequence is ahead of everything published.                                *)
IdsSane ==
  /\ \A e \in log : floor < e[1] /\ e[1] <= high
  /\ nextId > high

(* Within one epoch the published high never moves backwards.                *)
HighMonotoneWithinEpoch == [][epoch' = epoch => high' >= high]_vars

StateBound == nextId <= MaxId + 1 /\ fresh <= MaxEpoch + 1
=============================================================================
