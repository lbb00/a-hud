; Bounded interleaving model of stale lock recovery guarded by atomic
; unlink-if-inode-equals (CAS semantics on (path, expected_ino)).
;
; Expected result: unsat (no interleaving lets P1 unlink P2's freshly created lock
; or lets P3 acquire while P2 holds the lock).

(set-logic QF_LIA)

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

(declare-const p1_seen_ino Int)
(declare-const p2_holds Bool)
(declare-const p3_holds Bool)
(declare-const p1_deleted_live_lock Bool)

; Initial state: stale lock with inode 100.
(assert (= lock_ino_0 100))
(assert (= lock_owner_0 0))

; Step 0->1: P1 reads stale lock inode 100.
(assert (= p1_seen_ino lock_ino_0))
(assert (= lock_ino_1 lock_ino_0))
(assert (= lock_owner_1 lock_owner_0))

; Step 1->2: P2 unlinks stale lock 100 and atomically creates a distinct fresh inode (> 100).
; Explicit assumption: inode/generation identifiers are not reused across the race window
; (real POSIX filesystems may reuse inodes, so a practical atomic replacement requires a
; unique lock token/generation or unlinkat/rename semantics rather than bare inode equality).
(assert (> lock_ino_2 100))
(assert (= lock_owner_2 2))
(assert (= p2_holds true))

; Step 2->3: P1 attempts atomic unlink_if_inode_eq(lockPath, p1_seen_ino).
; Because inode comparison and unlink are indivisible, the lock is removed iff
; lock_ino_2 == p1_seen_ino; otherwise it remains untouched.
(assert (ite (= lock_ino_2 p1_seen_ino)
             (and (= lock_ino_3 0) (= lock_owner_3 0))
             (and (= lock_ino_3 lock_ino_2) (= lock_owner_3 lock_owner_2))))
(assert (= p1_deleted_live_lock (and (= lock_owner_2 2) (= lock_ino_3 0))))

; Step 3->4: P3 can only succeed with open("wx") when no lock file exists (lock_ino_3 == 0).
(assert (ite (= lock_ino_3 0)
             (and (> lock_ino_4 100) (not (= lock_ino_4 lock_ino_2)) (= lock_owner_4 3) (= p3_holds true))
             (and (= lock_ino_4 lock_ino_3) (= lock_owner_4 lock_owner_3) (= p3_holds false))))

; Assert the safety violation: either P1 deleted a live lock or dual ownership occurred.
(assert (or p1_deleted_live_lock (and p2_holds p3_holds)))

(check-sat)
