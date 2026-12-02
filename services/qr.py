"""
Pure-Python ISO/IEC 18004 QR Code Generator (Byte mode, Error Correction Level M, Versions 1-7).
Zero external dependencies; renders both terminal half-block art and inline SVG.
"""
from html import escape
from typing import List, Tuple

# GF(256) lookup tables for primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11D)
_EXP = [0] * 512
_LOG = [0] * 256
_x = 1
for _i in range(255):
    _EXP[_i] = _x
    _LOG[_x] = _i
    _x <<= 1
    if _x & 0x100:
        _x ^= 0x11D
for _i in range(255, 512):
    _EXP[_i] = _EXP[_i - 255]

# (total_data_cw, ec_cw_per_block, num_blocks, alignment_centers, remainder_bits) for EC Level M
_VERSION_SPEC_M = {
    1: (16, 10, 1, [], 0),
    2: (28, 16, 1, [6, 18], 7),
    3: (44, 26, 1, [6, 22], 7),
    4: (64, 18, 2, [6, 26], 7),
    5: (86, 24, 2, [6, 30], 7),
    6: (108, 16, 4, [6, 34], 7),
    7: (124, 18, 4, [6, 22, 38], 0),
}

# Format info bits (EC level M = 0b00, mask 0..7) precomputed with BCH(15,5) + 0x5412 mask
_FORMAT_INFO_M = [
    0x5412, 0x5125, 0x5E7C, 0x5B4B,
    0x45F9, 0x40CE, 0x4F97, 0x4AA0,
]

# Version 7 BCH(18,6) info bits
_VERSION_7_INFO = 0x07C94


def _gf_mul(a: int, b: int) -> int:
    if a == 0 or b == 0:
        return 0
    return _EXP[_LOG[a] + _LOG[b]]


def _rs_generator_poly(degree: int) -> List[int]:
    poly = [1]
    for i in range(degree):
        factor = [1, _EXP[i]]
        res = [0] * (len(poly) + 1)
        for j, p in enumerate(poly):
            for k, f in enumerate(factor):
                res[j + k] ^= _gf_mul(p, f)
        poly = res
    return poly


def _rs_encode(data: List[int], ec_count: int) -> List[int]:
    gen = _rs_generator_poly(ec_count)
    buf = list(data) + [0] * ec_count
    for i in range(len(data)):
        coef = buf[i]
        if coef != 0:
            for j in range(1, len(gen)):
                buf[i + j] ^= _gf_mul(gen[j], coef)
    return buf[len(data):]


def _select_version(byte_len: int) -> int:
    # Byte mode uses 4-bit mode + 8-bit length + up to 4-bit terminator = 16 bits (2 bytes overhead)
    for ver in range(1, 8):
        data_cw = _VERSION_SPEC_M[ver][0]
        if byte_len + 2 <= data_cw:
            return ver
    raise ValueError(f"Payload too long for QR V1-V7 Level M ({byte_len} bytes; max 122)")


def _encode_data_codewords(payload: bytes, version: int) -> List[int]:
    data_cw, ec_per_block, num_blocks, _, _ = _VERSION_SPEC_M[version]
    bits: List[int] = []

    def push_bits(val: int, count: int) -> None:
        for shift in range(count - 1, -1, -1):
            bits.append((val >> shift) & 1)

    # Byte mode indicator (0100) + 8-bit character count (V1-V9)
    push_bits(0b0100, 4)
    push_bits(len(payload), 8)
    for b in payload:
        push_bits(b, 8)

    capacity_bits = data_cw * 8
    # Terminator (up to 4 zero bits)
    term_len = min(4, capacity_bits - len(bits))
    push_bits(0, term_len)

    # Pad to byte boundary
    while len(bits) % 8 != 0:
        bits.append(0)

    # Convert to bytes and pad with alternating 0xEC, 0x11
    codewords = []
    for i in range(0, len(bits), 8):
        byte_val = 0
        for bit in bits[i : i + 8]:
            byte_val = (byte_val << 1) | bit
        codewords.append(byte_val)

    pad_bytes = (0xEC, 0x11)
    pad_idx = 0
    while len(codewords) < data_cw:
        codewords.append(pad_bytes[pad_idx % 2])
        pad_idx += 1

    # Split into equal blocks (all V1-V7 Level M specs have uniform block sizes)
    block_size = data_cw // num_blocks
    data_blocks: List[List[int]] = []
    ec_blocks: List[List[int]] = []
    for b_idx in range(num_blocks):
        block = codewords[b_idx * block_size : (b_idx + 1) * block_size]
        data_blocks.append(block)
        ec_blocks.append(_rs_encode(block, ec_per_block))

    # Interleave data codewords, then EC codewords
    interleaved: List[int] = []
    for i in range(block_size):
        for block in data_blocks:
            interleaved.append(block[i])
    for i in range(ec_per_block):
        for ec in ec_blocks:
            interleaved.append(ec[i])
    return interleaved


def _build_base_matrix(version: int) -> Tuple[List[List[int]], List[List[bool]]]:
    size = 17 + 4 * version
    grid = [[0] * size for _ in range(size)]
    is_func = [[False] * size for _ in range(size)]

    def set_func(r: int, c: int, val: int) -> None:
        if 0 <= r < size and 0 <= c < size:
            grid[r][c] = val
            is_func[r][c] = True

    def draw_finder(top_r: int, top_c: int) -> None:
        for dr in range(-1, 8):
            for dc in range(-1, 8):
                r, c = top_r + dr, top_c + dc
                if 0 <= r < size and 0 <= c < size:
                    is_border = dr in (-1, 7) or dc in (-1, 7)
                    is_ring = dr in (0, 6) or dc in (0, 6)
                    is_core = 2 <= dr <= 4 and 2 <= dc <= 4
                    val = 0 if is_border else (1 if (is_ring or is_core) else 0)
                    set_func(r, c, val)

    draw_finder(0, 0)
    draw_finder(0, size - 7)
    draw_finder(size - 7, 0)

    # Timing patterns
    for i in range(8, size - 8):
        val = 1 if i % 2 == 0 else 0
        set_func(6, i, val)
        set_func(i, 6, val)

    # Alignment patterns (skip only those overlapping the three finder regions)
    centers = _VERSION_SPEC_M[version][3]
    for cr in centers:
        for cc in centers:
            if (cr <= 8 and cc <= 8) or (cr <= 8 and cc >= size - 9) or (cr >= size - 9 and cc <= 8):
                continue
            for dr in range(-2, 3):
                for dc in range(-2, 3):
                    val = 1 if (abs(dr) == 2 or abs(dc) == 2 or (dr == 0 and dc == 0)) else 0
                    set_func(cr + dr, cc + dc, val)

    # Reserve format information areas (will be written after masking)
    for i in range(9):
        if not is_func[8][i]:
            set_func(8, i, 0)
        if not is_func[i][8]:
            set_func(i, 8, 0)
    for i in range(8):
        set_func(8, size - 1 - i, 0)
    for i in range(7):
        set_func(size - 1 - i, 8, 0)
    # Mandatory dark module
    set_func(4 * version + 9, 8, 1)

    # Version 7 version information blocks
    if version >= 7:
        for i in range(18):
            bit = (_VERSION_7_INFO >> i) & 1
            a = size - 11 + (i % 3)
            b = i // 3
            set_func(a, b, bit)
            set_func(b, a, bit)

    return grid, is_func


def _place_data_bits(grid: List[List[int]], is_func: List[List[bool]], data_bits: List[int]) -> None:
    size = len(grid)
    bit_idx = 0
    c = size - 1
    upward = True
    while c >= 0:
        if c == 6:
            c -= 1
            continue
        rows = range(size - 1, -1, -1) if upward else range(size)
        for r in rows:
            for dc in (0, -1):
                col = c + dc
                if col >= 0 and not is_func[r][col]:
                    grid[r][col] = data_bits[bit_idx] if bit_idx < len(data_bits) else 0
                    bit_idx += 1
        upward = not upward
        c -= 2


def _apply_format_bits(grid: List[List[int]], mask_id: int) -> None:
    size = len(grid)
    fmt = _FORMAT_INFO_M[mask_id]

    # Vertical format bits around top-left and bottom-left finders (bit 0 at top -> bit 14 at bottom)
    for v in range(15):
        bit = (fmt >> v) & 1
        if v < 6:
            grid[v][8] = bit
        elif v < 8:
            grid[v + 1][8] = bit
        else:
            grid[size - 15 + v][8] = bit

    # Horizontal format bits around top-right and top-left finders (bit 0 at right -> bit 14 at left)
    for h in range(15):
        bit = (fmt >> h) & 1
        if h < 8:
            grid[8][size - 1 - h] = bit
        elif h == 8:
            grid[8][7] = bit
        else:
            grid[8][14 - h] = bit


def _mask_condition(mask_id: int, r: int, c: int) -> bool:
    if mask_id == 0:
        return (r + c) % 2 == 0
    if mask_id == 1:
        return r % 2 == 0
    if mask_id == 2:
        return c % 3 == 0
    if mask_id == 3:
        return (r + c) % 3 == 0
    if mask_id == 4:
        return ((r // 2) + (c // 3)) % 2 == 0
    if mask_id == 5:
        return ((r * c) % 2) + ((r * c) % 3) == 0
    if mask_id == 6:
        return (((r * c) % 2) + ((r * c) % 3)) % 2 == 0
    return (((r + c) % 2) + ((r * c) % 3)) % 2 == 0


def _penalty_score(grid: List[List[int]]) -> int:
    size = len(grid)
    score = 0

    # Rule 1: 5+ consecutive same-color modules in row/col
    for line in list(grid) + [[grid[r][c] for r in range(size)] for c in range(size)]:
        run_color = line[0]
        run_len = 1
        for cell in line[1:]:
            if cell == run_color:
                run_len += 1
            else:
                if run_len >= 5:
                    score += 3 + (run_len - 5)
                run_color = cell
                run_len = 1
        if run_len >= 5:
            score += 3 + (run_len - 5)

    # Rule 2: 2x2 blocks of same color
    for r in range(size - 1):
        for c in range(size - 1):
            v = grid[r][c]
            if v == grid[r][c + 1] == grid[r + 1][c] == grid[r + 1][c + 1]:
                score += 3

    # Rule 3: 1:1:3:1:1 finder-like patterns with 4-module quiet zone
    pattern_a = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0]
    pattern_b = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1]
    for line in list(grid) + [[grid[r][c] for r in range(size)] for c in range(size)]:
        for i in range(size - 10):
            seg = line[i : i + 11]
            if seg == pattern_a or seg == pattern_b:
                score += 40

    # Rule 4: dark module balance deviation from 50%
    dark = sum(sum(row) for row in grid)
    total = size * size
    pct = (dark * 100) // total
    prev_mult = abs(pct - (pct % 5) - 50) // 5
    next_mult = abs(pct + (5 - (pct % 5)) - 50) // 5
    score += min(prev_mult, next_mult) * 10
    return score


def generate_qr_matrix(text: str, border: int = 2) -> List[List[bool]]:
    """
    Encodes UTF-8 `text` as a QR Code matrix (True = dark module, False = light module),
    including a light `border` quiet zone around all 4 edges.
    """
    payload = text.encode("utf-8")
    version = _select_version(len(payload))
    codewords = _encode_data_codewords(payload, version)
    remainder_bits = _VERSION_SPEC_M[version][4]

    data_bits: List[int] = []
    for cw in codewords:
        for shift in range(7, -1, -1):
            data_bits.append((cw >> shift) & 1)
    data_bits.extend([0] * remainder_bits)

    base_grid, is_func = _build_base_matrix(version)
    _place_data_bits(base_grid, is_func, data_bits)
    size = len(base_grid)

    best_grid = None
    best_score = 10**9
    for mask_id in range(8):
        cand = [row[:] for row in base_grid]
        for r in range(size):
            for c in range(size):
                if not is_func[r][c] and _mask_condition(mask_id, r, c):
                    cand[r][c] ^= 1
        _apply_format_bits(cand, mask_id)
        sc = _penalty_score(cand)
        if sc < best_score:
            best_score = sc
            best_grid = cand

    assert best_grid is not None
    full_size = size + 2 * border
    result = [[False] * full_size for _ in range(full_size)]
    for r in range(size):
        for c in range(size):
            if best_grid[r][c] == 1:
                result[r + border][c + border] = True
    return result


def render_qr_terminal(text: str, border: int = 2) -> str:
    """
    Renders QR matrix using compact Unicode half-blocks with explicit black-on-white
    ANSI styling so phone cameras read reliably on both dark and light terminal themes.
    """
    matrix = generate_qr_matrix(text, border=border)
    rows = len(matrix)
    cols = len(matrix[0])
    # Force black foreground (30) on bright white background (107)
    # Dark module -> black foreground/background block; Light module -> bright white
    lines: List[str] = []
    for r in range(0, rows, 2):
        line_chars: List[str] = ["\033[30;107m"]
        for c in range(cols):
            top = matrix[r][c]
            bot = matrix[r + 1][c] if r + 1 < rows else False
            if top and bot:
                line_chars.append("█")
            elif top and not bot:
                line_chars.append("▀")
            elif not top and bot:
                line_chars.append("▄")
            else:
                line_chars.append(" ")
        line_chars.append("\033[0m")
        lines.append("".join(line_chars))
    return "\n".join(lines)


def render_qr_svg(text: str, module_size: int = 8, border: int = 2) -> str:
    """Renders QR code as a crisp standalone SVG string."""
    matrix = generate_qr_matrix(text, border=border)
    n = len(matrix)
    dim = n * module_size
    rects = []
    for r in range(n):
        for c in range(n):
            if matrix[r][c]:
                rects.append(f'<rect x="{c * module_size}" y="{r * module_size}" width="{module_size}" height="{module_size}"/>')
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {dim} {dim}" '
        f'width="{dim}" height="{dim}" shape-rendering="crispEdges">'
        f'<rect width="100%" height="100%" fill="#ffffff"/>'
        f'<g fill="#11111b" aria-label="{escape(text)}">{"".join(rects)}</g>'
        f'</svg>'
    )
