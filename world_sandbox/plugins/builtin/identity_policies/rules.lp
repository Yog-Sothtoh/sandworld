% Builtin Zone A Plugin: identity_policies (Clingo ASP)
% Facts:
%   entity_policy(E, Policy).
%   substrate_change(E, OldSub, NewSub, HasLineage).
%   memory_break(E, OldMem, NewMem, HasCarryover).
%   decoupled_missing_required_host(E, HostId).
%   inseparable_pair(EdgeId, Src, Dst).
%   entity_exists(E, Flag). % Flag: 1 or 0
%   entity_domain(E, Dom).
%   shared_group_member(GroupId, MemberId).
%   member_stance(MemberId, TargetId, Stance).

% 1. physical_continuous: substrate cannot switch abruptly without lineage/transfer
violation("IDENTITY_PHYSICAL_DISCONTINUITY", E, OldSub, NewSub) :-
    entity_policy(E, "physical_continuous"),
    substrate_change(E, OldSub, NewSub, 0),
    OldSub != NewSub.

% 2. memory_continuous: memory signature cannot break without MEMORY_CARRYOVER lineage
violation("IDENTITY_MEMORY_BREAK", E, OldMem, NewMem) :-
    entity_policy(E, "memory_continuous"),
    memory_break(E, OldMem, NewMem, 0),
    OldMem != NewMem.

% 3. substrate_decoupled: warn only when an explicitly required host is missing
warning("IDENTITY_DECOUPLED_HOST_MISSING", E, HostId) :-
    entity_policy(E, "substrate_decoupled"),
    decoupled_missing_required_host(E, HostId).

% 4. inseparable_co_principle: both endpoints must coexist in-world and share domain
violation("INSEPARABLE_CO_PRINCIPLE_EXISTENCE", Src, Dst, EdgeId) :-
    inseparable_pair(EdgeId, Src, Dst),
    entity_exists(Src, F1),
    entity_exists(Dst, F2),
    F1 != F2.

violation("INSEPARABLE_CO_PRINCIPLE_SEPARATED", Src, Dst, EdgeId) :-
    inseparable_pair(EdgeId, Src, Dst),
    entity_exists(Src, 1),
    entity_exists(Dst, 1),
    entity_domain(Src, D1),
    entity_domain(Dst, D2),
    D1 != D2.

% 5. shared_mind_group: divergent affirmative/negative stances among shared-mind members
warning("SHARED_MIND_DIVERGENCE", GroupId, M1, TargetId) :-
    shared_group_member(GroupId, M1),
    shared_group_member(GroupId, M2),
    M1 < M2,
    member_stance(M1, TargetId, "believes"),
    member_stance(M2, TargetId, "denies").

warning("SHARED_MIND_DIVERGENCE", GroupId, M1, TargetId) :-
    shared_group_member(GroupId, M1),
    shared_group_member(GroupId, M2),
    M1 < M2,
    member_stance(M1, TargetId, "denies"),
    member_stance(M2, TargetId, "believes").

#show violation/4.
#show warning/3.
#show warning/4.
