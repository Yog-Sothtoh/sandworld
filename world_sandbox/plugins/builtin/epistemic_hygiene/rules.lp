% Builtin Zone A Plugin: epistemic_hygiene (Clingo ASP)
% Facts:
%   literal_claim(ClaimId, SubjectId, Pred, Val, TruthVal, Modality).
%   premature_knowledge(ObserverId, TargetId, ClaimId).
%   redaction_breach(ObserverId, TargetId, RefId).
%   apophatic_positive(SubjectId, ClaimId, Pred).
%   immutable_mutation(TargetId, EdgeOrRef, AttrOrState).
%   meta_depth_exceeded(EntityId, Depth, Limit).

% 1. Belnap truth conflict (true vs false, or distinct true values) unless paraconsistent_both
warning("BELNAP_TRUTH_CONFLICT", Subj, Pred) :-
    literal_claim(C1, Subj, Pred, V1, "true", M1),
    literal_claim(C2, Subj, Pred, V2, "true", M2),
    C1 < C2,
    V1 != V2,
    M1 != "paraconsistent_both",
    M2 != "paraconsistent_both".

warning("BELNAP_TRUTH_CONFLICT", Subj, Pred) :-
    literal_claim(_, Subj, Pred, _, "true", M1),
    literal_claim(_, Subj, Pred, _, "false", M2),
    M1 != "paraconsistent_both",
    M2 != "paraconsistent_both".

% 2. Premature knowledge leak before received_at_by_observer
violation("PREMATURE_KNOWLEDGE_LEAK", Obs, Target, ClaimId) :-
    premature_knowledge(Obs, Target, ClaimId).

% 3. RedactionMask breach by non-exempt observer
violation("REDACTION_MASK_BREACH", Obs, Target, RefId) :-
    redaction_breach(Obs, Target, RefId).

% 4. Forbidden positive literal predication on apophatic_only handle
violation("APOPHATIC_POSITIVE_ASSERTION", Subj, ClaimId, Pred) :-
    apophatic_positive(Subj, ClaimId, Pred).

% 5. Attempted quality/state mutation on quality_neutral_immutable target
violation("IMMUTABLE_TARGET_MUTATION", Target, Ref, Detail) :-
    immutable_mutation(Target, Ref, Detail).

% 6. Metanarrative reflection depth exceeds bound
violation("METANARRATIVE_DEPTH_EXCEEDED", EntityId, Depth, Limit) :-
    meta_depth_exceeded(EntityId, Depth, Limit).

#show violation/4.
#show warning/3.
