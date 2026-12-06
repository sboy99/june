"""A synthetic, deterministic labelled recall set.

Every query has exactly one gold record. Exact-match queries (id, name, tool, error) are
natural sentences that carry one rare token among words the noise records also use, which
dilutes a bag-of-words vector. Paraphrase queries share meaning and some words with their
gold record. Nothing here is random: the set is the same on every run.
"""

from dataclasses import dataclass
from typing import Literal

Category = Literal["id", "name", "tool", "error", "paraphrase"]
EXACT_CATEGORIES: tuple[Category, ...] = ("id", "name", "tool", "error")

_SUBJECTS = (
    "deployment pipeline",
    "nightly job",
    "retry loop",
    "status update",
    "review meeting",
    "ticket queue",
    "log output",
    "project work",
    "release checklist",
    "build server",
)
_VERBS = ("was discussed in", "was reviewed during", "is tracked by", "was delayed by", "needs")
_OBJECTS = (
    "the weekly planning call",
    "the on call rotation",
    "the quarterly roadmap",
    "the team retrospective",
    "the vendor contract",
    "the staging environment",
)
_IDS = (
    "PRJ-4821",
    "OPS-1177",
    "SHIP-530",
    "BUG-9034",
    "REL-2208",
    "INC-6612",
    "DOC-3145",
    "SEC-7783",
    "API-2951",
    "UX-8406",
    "DB-1329",
    "QA-5570",
    "CI-9918",
    "INF-4067",
    "MKT-2634",
)
_FIRST = (
    "Ingrid",
    "Mateo",
    "Priya",
    "Tobias",
    "Noor",
    "Lucia",
    "Kenji",
    "Amara",
    "Dmitri",
    "Sofia",
    "Rahul",
    "Elif",
    "Bjorn",
    "Chiara",
    "Tariq",
)
_LAST = (
    "Vasquez",
    "Okonkwo",
    "Lindqvist",
    "Haddad",
    "Moreau",
    "Nakamura",
    "Petrov",
    "Adeyemi",
    "Brandt",
    "Castellano",
    "Dubois",
    "Eriksen",
    "Fontaine",
    "Gutierrez",
    "Hashemi",
)
_TOOLS = (
    "fs_read_lines",
    "kv_put_batch",
    "git_blame_range",
    "pdf_extract_tables",
    "dns_lookup_txt",
    "csv_pivot_rows",
    "img_resize_crop",
    "log_tail_follow",
    "sql_explain_plan",
    "zip_list_entries",
)
_ERRORS = (
    "ORA-00942",
    "E_CONN_RESET_4521",
    "SIGSEGV_0x7f3a",
    "HTTP_418_TEAPOT",
    "ENOSPC_DISK_FULL",
    "ERR_CERT_AUTHORITY_INVALID",
    "TLS_HANDSHAKE_TIMEOUT_77",
    "KeyError_session_cursor",
    "DEADLOCK_DETECTED_T9",
    "OOMKilled_137",
)
_ID_NOTES = ("is blocked on legal sign off", "ships after the audit", "waits for budget approval")
_PARAPHRASES = (
    (
        "The user enjoys hiking in the mountains every weekend",
        "does the user like hiking trips in the mountains",
    ),
    (
        "The user is allergic to peanuts and shellfish",
        "which foods make the user ill because of allergy",
    ),
    (
        "The user's daughter plays violin in a youth orchestra",
        "what instrument does the daughter of the user play",
    ),
    ("The user prefers dark roast coffee with oat milk", "how does the user take coffee with milk"),
    (
        "The user commutes by bicycle to the office downtown",
        "does the user travel to the office by bicycle",
    ),
    (
        "The user is learning Portuguese before a trip to Lisbon",
        "which language is the user studying for the Lisbon trip",
    ),
    (
        "The user adopted a grey cat named Biscuit last spring",
        "what is the name of the cat the user adopted",
    ),
    ("The user runs a half marathon every October", "does the user run a marathon in autumn"),
    (
        "The user dislikes meetings scheduled before nine in the morning",
        "what does the user think about early morning meetings",
    ),
    (
        "The user keeps a vegetable garden with tomatoes and basil",
        "what vegetables does the user grow in the garden",
    ),
    (
        "The user wants to buy a second hand electric car next year",
        "is the user planning to purchase an electric car",
    ),
    ("The user plays chess online on Sunday evenings", "when does the user play chess online"),
    (
        "The user's sister lives in Toronto and works as a nurse",
        "where does the sister of the user live and work",
    ),
    ("The user is saving money for a house deposit", "what is the user saving money for"),
    (
        "The user reads science fiction novels before bed",
        "what does the user read before going to bed",
    ),
    (
        "The user finds spicy food too hot and avoids chili",
        "does the user avoid chili because food is too spicy",
    ),
    (
        "The user volunteers at an animal shelter on Saturdays",
        "what does the user do at the animal shelter on Saturdays",
    ),
    (
        "The user uses a standing desk and a vertical mouse",
        "which desk and mouse does the user use",
    ),
    (
        "The user takes the night train when visiting Berlin",
        "how does the user travel when visiting Berlin",
    ),
    (
        "The user supports a local football club and attends home games",
        "does the user attend games of a football club",
    ),
    (
        "The user practices meditation for ten minutes each morning",
        "how long does the user meditate in the morning",
    ),
    (
        "The user dreams of sailing around the Mediterranean",
        "does the user want to sail across the Mediterranean",
    ),
    ("The user collects vintage film cameras", "what does the user collect among old cameras"),
    (
        "The user is vegetarian except for fish on holidays",
        "does the user eat fish on holidays as a vegetarian",
    ),
    (
        "The user's birthday is on the fourteenth of March",
        "when is the birthday of the user in March",
    ),
    (
        "The user prefers window seats on long flights",
        "which seat does the user prefer on long flights",
    ),
    ("The user donates blood every three months", "how often does the user donate blood"),
    (
        "The user writes a gratitude journal each evening",
        "what does the user write in the evening journal",
    ),
    ("The user dislikes loud open plan offices", "how does the user feel about noisy open offices"),
    ("The user takes piano lessons on Thursdays", "which day are the piano lessons of the user"),
)


@dataclass(frozen=True, slots=True)
class Record:
    id: str
    text: str


@dataclass(frozen=True, slots=True)
class Query:
    text: str
    gold_id: str
    category: Category


@dataclass(frozen=True, slots=True)
class RecallSet:
    records: tuple[Record, ...]
    queries: tuple[Query, ...]


def _noise() -> list[Record]:
    """Generic sentences built from the same words the exact-match queries use."""
    records: list[Record] = []
    for i, subject in enumerate(_SUBJECTS):
        for j, verb in enumerate(_VERBS):
            obj = _OBJECTS[(i + j) % len(_OBJECTS)]
            other = _SUBJECTS[(i + 2 * j + 1) % len(_SUBJECTS)]
            records.append(Record(f"noise-{i}-{j}", f"The {subject} {verb} {obj} and the {other}"))
    return records


def _id_set() -> tuple[list[Record], list[Query]]:
    records, queries = [], []
    for i, ticket in enumerate(_IDS):
        rid = f"id-{i}"
        records.append(Record(rid, f"Ticket {ticket} {_ID_NOTES[i % len(_ID_NOTES)]}"))
        queries.append(Query(f"what is the ticket {ticket} about", rid, "id"))
    return records, queries


def _name_set() -> tuple[list[Record], list[Query]]:
    records, queries = [], []
    for i, first in enumerate(_FIRST):
        name = f"{first} {_LAST[(i * 4) % len(_LAST)]}"
        rid = f"name-{i}"
        records.append(Record(rid, f"Contact {name} owns the vendor contract"))
        queries.append(Query(f"what is the contact {name} about", rid, "name"))
    return records, queries


def _tool_set() -> tuple[list[Record], list[Query]]:
    records, queries = [], []
    for i, tool in enumerate(_TOOLS):
        rid = f"tool-{i}"
        records.append(Record(rid, f"Tool {tool} handles bulk input"))
        queries.append(Query(f"what is the tool {tool} for", rid, "tool"))
    return records, queries


def _error_set() -> tuple[list[Record], list[Query]]:
    records, queries = [], []
    for i, error in enumerate(_ERRORS):
        rid = f"error-{i}"
        records.append(Record(rid, f"Error {error} means the connection was refused"))
        queries.append(Query(f"what is the error {error} about", rid, "error"))
    return records, queries


def _paraphrase_set() -> tuple[list[Record], list[Query]]:
    records = [Record(f"para-{i}", text) for i, (text, _) in enumerate(_PARAPHRASES)]
    queries = [Query(q, f"para-{i}", "paraphrase") for i, (_, q) in enumerate(_PARAPHRASES)]
    return records, queries


def build_recall_set() -> RecallSet:
    records = _noise()
    queries: list[Query] = []
    for part in (_id_set(), _name_set(), _tool_set(), _error_set(), _paraphrase_set()):
        records.extend(part[0])
        queries.extend(part[1])
    return RecallSet(records=tuple(records), queries=tuple(queries))
