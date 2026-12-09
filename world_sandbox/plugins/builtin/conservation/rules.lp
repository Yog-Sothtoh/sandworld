% Builtin Zone A Plugin: conservation (Clingo ASP)
% Facts:
%   unique_holder(ItemId, Role, HolderId, Slot).
%   exempt_item(ItemId).
%   field_out_of_bounds(EntityId, FieldName, Detail).
%   pool_conservation_breach(PoolId, Detail).
%   unbridged_cross_branch(EdgeId, SrcBranch, DstBranch).

% 1. Unique item simultaneously owned or held by two distinct holders
violation("UNIQUE_ITEM_DUAL_HOLD", ItemId, HolderA, HolderB) :-
    unique_holder(ItemId, Role, HolderA, Slot),
    unique_holder(ItemId, Role, HolderB, Slot),
    HolderA < HolderB,
    not exempt_item(ItemId).

% 2. ResourceField exceeds configured min_value or max_value bounds
violation("RESOURCE_FIELD_OUT_OF_BOUNDS", EntityId, FieldName, Detail) :-
    field_out_of_bounds(EntityId, FieldName, Detail).

% 3. Pooled ResourceField conserved_total violated
violation("RESOURCE_POOL_CONSERVATION", PoolId, Detail) :-
    pool_conservation_breach(PoolId, Detail).

% 4. Cross-branch relation leak without traversal bridge or paraconsistent merge
violation("CROSS_BRANCH_ISOLATION", EdgeId, SrcBranch, DstBranch) :-
    unbridged_cross_branch(EdgeId, SrcBranch, DstBranch).

#show violation/3.
#show violation/4.
