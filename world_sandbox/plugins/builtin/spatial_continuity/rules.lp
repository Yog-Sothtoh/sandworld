% Builtin Zone A Plugin: spatial_continuity (Clingo ASP)
% Inputs supplied from read-only snapshot facts:
%   entity_at_slot(E, Container, Slot).
%   transition(E, FromC, ToC, FromSlot, ToSlot).
%   open_link(A, B).
%   blocked_link(A, B).
%   same_open_parent(A, B).
%   entity_domain(C, Dom).
%   bridged_domains(D1, D2).
%   exempt_co_occupancy(E).
%   exempt_transition(E, FromSlot, ToSlot).
%   has_passage_graph(Dom).

% Transitive reachability over open links
reachable(A, B) :- open_link(A, B).
reachable(A, C) :- reachable(A, B), open_link(B, C).

% Bidirectional domain bridge
domain_bridged(D1, D2) :- bridged_domains(D1, D2).
domain_bridged(D2, D1) :- bridged_domains(D1, D2).
domain_bridged(D, D) :- entity_domain(_, D).

% 1. Simultaneous bilocation / exclusive co-occupancy conflict
violation("SPATIAL_CO_OCCUPANCY", E, C1, C2) :-
    entity_at_slot(E, C1, S),
    entity_at_slot(E, C2, S),
    C1 < C2,
    not exempt_co_occupancy(E).

% 2. Transition across an explicitly blocked/collapsed/sealed link without open bypass
violation("BLOCKED_CONTAINER_TRANSITION", E, FromC, ToC) :-
    transition(E, FromC, ToC, S1, S2),
    FromC != ToC,
    blocked_link(FromC, ToC),
    not reachable(FromC, ToC),
    not exempt_transition(E, S1, S2).

% 3. Cross-domain teleportation without open link or BridgeContract
violation("UNBRIDGED_DOMAIN_TELEPORT", E, FromC, ToC) :-
    transition(E, FromC, ToC, S1, S2),
    FromC != ToC,
    entity_domain(FromC, D1),
    entity_domain(ToC, D2),
    D1 != D2,
    not domain_bridged(D1, D2),
    not reachable(FromC, ToC),
    not exempt_transition(E, S1, S2).

% 4. Same-domain teleportation when a passage graph governs the domain and no open path exists
violation("SPATIAL_TELEPORTATION", E, FromC, ToC) :-
    transition(E, FromC, ToC, S1, S2),
    FromC != ToC,
    entity_domain(FromC, D),
    entity_domain(ToC, D),
    has_passage_graph(D),
    not blocked_link(FromC, ToC),
    not reachable(FromC, ToC),
    not same_open_parent(FromC, ToC),
    not exempt_transition(E, S1, S2).

#show violation/4.
