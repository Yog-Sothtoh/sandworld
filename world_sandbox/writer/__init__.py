"""WorldSandbox V3 AI/Agent writing brain (Zone A, zero external LLM API calls)."""

from world_sandbox.writer.brief_compiler import compile_writing_brief, hippo_ppr
from world_sandbox.writer.feasibility import check_scene_feasibility, propose_chapter_delta
from world_sandbox.writer.manuscript import CHAPTER_SYNC_STATES, ManuscriptManager

__all__ = [
    "CHAPTER_SYNC_STATES",
    "ManuscriptManager",
    "check_scene_feasibility",
    "compile_writing_brief",
    "hippo_ppr",
    "propose_chapter_delta",
]
