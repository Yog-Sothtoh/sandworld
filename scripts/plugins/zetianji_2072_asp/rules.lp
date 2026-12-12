% Zetianji 2072 (泽天记) Declarative Clingo ASP Consistency Rules
% Pure declarative ASP (no #script, python, lua, @-calls, or #include).

% 1. Active human actors (not dead) must have a spatial anchor at snapshot time
human_actor(E) :- entity(E, "character", _).
human_actor(E) :- entity(E, "squad_member", _).
is_dead(E) :- entity_state(E, "vital_status", "dead", _).
has_location(E) :- located_in(E, _, _).

warning(unanchored_actor, E, "Living actor has no spatial anchor at snapshot time") :-
    human_actor(E),
    not is_dead(E),
    not has_location(E).

% 2. Physical non-ubiquity: a human actor cannot simultaneously occupy two distinct containers
%    during overlapping time intervals [S1, E1) and [S2, E2)
violation(dual_location_conflict, E, C1, C2) :-
    human_actor(E),
    located_in_interval(E, C1, S1, E1),
    located_in_interval(E, C2, S2, E2),
    C1 < C2,
    S1 < E2,
    S2 < E1.

% 3a. Dead-actor anchor integrity: once an actor is marked dead at DTime, they cannot hold
%     an active spatial anchor extending past DTime
violation(dead_actor_active_anchor, E, C, DTime) :-
    human_actor(E),
    entity_state(E, "vital_status", "dead", DTime),
    located_in_interval(E, C, _, End),
    End > DTime.

% 3b. Dead-actor event integrity: once an actor is marked dead at DTime, they cannot
%     participate in any event ending after DTime
violation(dead_actor_in_event, E, Ev, DTime) :-
    human_actor(E),
    entity_state(E, "vital_status", "dead", DTime),
    event_participant(Ev, E),
    event_span(Ev, _, _, T1),
    T1 > DTime.

% 4. Epistemic asymmetry detection: conflicting claims on the same (subject, predicate)
epistemic_conflict(S, P) :-
    claim(ID1, S, P, V1, _),
    claim(ID2, S, P, V2, _),
    ID1 < ID2,
    V1 != V2.

info(epistemic_asymmetry, S, P) :-
    epistemic_conflict(S, P).

% 5. Bio-containment breach alert when SEERS has escaped the storage capsule
info(bio_containment_breach, "loc_qilin_landfill", "SEERS escaped via bio-necromancy") :-
    entity_state("char_seers", "seers_containment", "escaped_spreading", _).

% 6. Smuggled tactical bioweapon alert (e.g., Chimera Tyrant smuggled into Chines)
warning(unauthorized_bioweapon_smuggling, E, "Smuggled tactical bioweapon deployed without alliance consent") :-
    entity(E, "bioweapon", _),
    entity_state(E, "deployment_status", "smuggled_active", _).

% 7. MAD contingency escalation notice
info(mad_deterrence_active, "fac_chimera", "VJ MAD contingency with 13 AI competitors revealed") :-
    claim(_, "fac_chimera", "strategic_objective", "mad_13_competitors_and_tyrant_smuggled", _).

#show violation/4.
#show warning/3.
#show info/3.
