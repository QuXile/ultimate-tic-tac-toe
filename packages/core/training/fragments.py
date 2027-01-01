"""Temporary, atomic search results. The receipt covers the input order and output bytes."""
import hashlib

import numpy as np

from workspace import atomic_file, read, sha, write


def bind_config(path, config):
    if path.exists():
        if read(path) != config:
            raise ValueError("已生成的分片来源、程序或参数变化")
    else:
        write(path, config)
    return bytes.fromhex(sha(path))


def fill(path, version, start, ids, inputs, output, compute):
    """Populate a preallocated row slice. Never infer completeness from file alignment."""
    digest = hashlib.sha256(version)
    digest.update(np.asarray((start, len(ids), *output.shape), dtype="<u8"))
    digest.update(output.dtype.str.encode())
    digest.update(np.ascontiguousarray(ids, dtype="<i8"))
    digest.update(np.ascontiguousarray(inputs))
    if path.exists():
        with path.open("rb") as stream:
            receipt = stream.read(digest.digest_size)
            if stream.readinto(output) != output.nbytes or stream.read(1):
                raise ValueError(f"分片长度异常 {path}")
        digest.update(output)
        if digest.digest() != receipt:
            raise ValueError(f"分片输入或结果不匹配 {path}")
        return
    rows = compute()
    if rows.shape != output.shape or rows.dtype != output.dtype:
        raise ValueError(f"搜索结果与分片尺寸或类型不符 {path}")
    output[:] = rows
    digest.update(output)
    with atomic_file(path) as stream:
        stream.write(digest.digest())
        stream.write(output)
