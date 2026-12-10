% Builtin Zone A Plugin: state_machines (Clingo ASP)
% Zero hardcoded state labels: all semantics come strictly from registry metadata facts.
%   declared_machine(MachineId).
%   allowed_state(MachineId, Val).
%   has_transition_table(MachineId).
%   allowed_transition(MachineId, FromVal, ToVal).
%   blocking_state(MachineId, Val).
%   entity_state_at(E, MachineId, Val, Idx).
%   state_step(E, MachineId, FromVal, ToVal, Idx).
%   action_while_in_state(E, MachineId, Val, ActRef).

% 1. Undeclared state value for a machine that declares an allowed state vocabulary
has_allowed_states(M) :- allowed_state(M, _).
violation("UNDECLARED_STATE_VALUE", E, M, Val) :-
    entity_state_at(E, M, Val, _),
    declared_machine(M),
    has_allowed_states(M),
    not allowed_state(M, Val).

% 2. Forbidden transition between consecutive state records
violation("FORBIDDEN_STATE_TRANSITION", E, M, ToVal) :-
    state_step(E, M, FromVal, ToVal, _),
    has_transition_table(M),
    FromVal != ToVal,
    not allowed_transition(M, FromVal, ToVal).

% 3. Entity performing an active action while in a registry-declared blocking_state
violation("BLOCKING_STATE_ACTION", E, ActRef, Val) :-
    action_while_in_state(E, M, Val, ActRef),
    blocking_state(M, Val).

#show violation/4.
