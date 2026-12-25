; Bounded interleaving model of acquireHygieneLock (packages/provider/src/io.ts).
; Models the non-atomic stat -> stat -> unlink sequence against concurrent open("wx").
;
; Expected result: sat (witnesses the real TOCTOU race where P1 deletes P2's live lock
; and P3 subsequently acquires the lock while P2 still holds it).

(set-logic QF_LIA)

; Lock file state at each step k in 0..4:
;   lock_ino_k = 0 means no file exists; > 0 is the inode id.
;   lock_owner_k = 0 (stale/none), 1 (P1), 2 (P2), 3 (P3).
(declare-const lock_ino_0 Int)
(declare-const lock_ino_1 Int)
(declare-const lock_ino_2 Int)
(declare-const lock_ino_3 Int)
(declare-const lock_ino_4 Int)

(declare-const lock_owner_0 Int)
(declare-const lock_owner_1 Int)
(declare-const lock_owner_2 Int)
(declare-const lock_owner_3 Int)
(declare-const lock_owner_4 Int)

(declare-const p1_seen_before Int)
(declare-const p1_seen_current Int)
(declare-const p2_holds Bool)
(declare-const p3_holds Bool)
(declare-const p1_deleted_live_lock Bool)

; Initial state: stale lock with inode 100, no live owner.
(assert (= lock_ino_0 100))
(assert (= lock_owner_0 0))

; Step 0->1: P1 runs first stat() and second stat(), confirming inode 100 is stale
; and unchanged; P1 has NOT executed unlink() yet.
(assert (= p1_seen_before lock_ino_0))
(assert (= p1_seen_current lock_ino_0))
(assert (= p1_seen_before p1_seen_current))
(assert (= lock_ino_1 lock_ino_0))
(assert (= lock_owner_1 lock_owner_0))

; Step 1->2: P2 observes stale lock 100, unlinks it, and creates fresh lock 200 via O_EXCL.
(assert (= lock_ino_2 200))
(assert (= lock_owner_2 2))
(assert (= p2_holds true))

; Step 2->3: P1 resumes and executes plain unlink(lockPath) — path-based, not inode-guarded.
(assert (= lock_ino_3 0))
(assert (= lock_owner_3 0))
(assert (= p1_deleted_live_lock (and (= lock_owner_2 2) (= lock_ino_3 0))))

; Step 3->4: P3 runs open(lockPath, "wx") and succeeds while P2 still believes it holds the lock.
(assert (= lock_ino_4 300))
(assert (= lock_owner_4 3))
(assert (= p3_holds (and (= lock_ino_3 0) (= lock_owner_4 3))))

; Mutual-exclusion violation: P1 deleted P2's live lock AND both P2 and P3 hold the lock.
(assert p1_deleted_live_lock)
(assert (and p2_holds p3_holds))

(check-sat)
(get-value (p1_seen_before p1_seen_current lock_ino_2 lock_owner_2 lock_ino_3 lock_ino_4 lock_owner_4 p1_deleted_live_lock p2_holds p3_holds))
