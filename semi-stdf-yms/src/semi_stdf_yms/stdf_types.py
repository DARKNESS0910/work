"""STDF V4 constants, record definitions, and structured data models."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Optional

# STDF V4 Record Type/Subtype pairs (REC_TYP, REC_SUB)
REC_FAR = (0, 10)   # File Attributes Record
REC_ATR = (0, 20)   # Audit Trail Record
REC_MIR = (1, 10)   # Master Information Record
REC_MRR = (1, 20)   # Master Results Record
REC_PCR = (1, 30)   # Part Count Record
REC_HBR = (1, 40)   # Hardware Bin Record
REC_SBR = (1, 50)   # Software Bin Record
REC_PMR = (1, 60)   # Pin Map Record
REC_WIR = (2, 10)   # Wafer Information Record
REC_WRR = (2, 20)   # Wafer Results Record
REC_WCR = (2, 30)   # Wafer Configuration Record
REC_PIR = (5, 10)   # Part Information Record
REC_PRR = (5, 20)   # Part Results Record
REC_PTR = (15, 10)  # Parametric Test Record
REC_FTR = (15, 20)  # Functional Test Record

# PART_FLG bit masks in PRR
PART_FLG_RETEST_MASK = 0x03     # Bit 0 or 1: superseding/retest part
PART_FLG_ABNORMAL_END = 0x04    # Bit 2: part did not complete testing normally
PART_FLG_FAIL = 0x08            # Bit 3: 1 = Fail, 0 = Pass
PART_FLG_NO_PASS_FAIL = 0x10    # Bit 4: 1 = No pass/fail indication

# TEST_FLG bit masks in PTR / FTR
TEST_FLG_ALARM = 0x01           # Bit 0: Alarm detected
TEST_FLG_NO_RESULT = 0x02       # Bit 1: Result field not valid
TEST_FLG_UNRELIABLE = 0x04      # Bit 2: Result unreliable
TEST_FLG_TIMEOUT = 0x08         # Bit 3: Timeout occurred
TEST_FLG_NOT_EXECUTED = 0x10    # Bit 4: Test not executed
TEST_FLG_ABORTED = 0x20         # Bit 5: Test aborted
TEST_FLG_NO_PASS_FAIL = 0x40    # Bit 6: Pass/fail flag invalid
TEST_FLG_FAIL = 0x80            # Bit 7: 1 = Test failed, 0 = Test passed

# CPU_TYPE mapping per STDF V4 specification
CPU_TYPE_LITTLE_ENDIAN = 2      # x86 / x64
CPU_TYPE_BIG_ENDIAN = 1         # Sun SPARC / Motorola

# Invalid coordinate sentinel in PRR
INVALID_COORD = -32768


@dataclass(slots=True)
class MesContext:
    """EAP/MES context metadata injected at ingestion time."""

    fab_or_osat_site: str = "OSAT_TW_01"
    tester_id: str = "ATE_93K_01"
    test_head: int = 1
    load_board_id: str = "LB_A102"
    probe_card_id: str = "PC_W880"
    stage: str = "CP1"  # e.g., CP1, CP2, FT1
    recipe_id: str = "RCP_SOC_V4"


@dataclass(slots=True)
class LotMetadata:
    """Lot-level metadata extracted from MIR/MRR."""

    lot_id: str = "UNKNOWN_LOT"
    part_typ: str = "UNKNOWN_PART"
    node_nam: str = "UNKNOWN_TESTER"
    tstr_typ: str = ""
    job_nam: str = ""
    job_rev: str = ""
    exec_typ: str = ""
    exec_ver: str = ""
    mode_cod: str = "P"
    test_cod: str = ""
    setup_t: int = 0
    start_t: int = 0
    finish_t: int = 0
    cpu_type: int = CPU_TYPE_LITTLE_ENDIAN
    stdf_ver: int = 4


@dataclass(slots=True)
class ParseStats:
    """Summary metrics for an STDF parsing / ingestion run."""

    source_file: str
    file_size_bytes: int
    records_total: int = 0
    parts_count: int = 0
    parametric_count: int = 0
    wafers_count: int = 0
    truncated_tail_bytes: int = 0
    elapsed_sec: float = 0.0
    record_counts: dict[str, int] = field(default_factory=dict)
    lot_metadata: Optional[LotMetadata] = None
