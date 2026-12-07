import json
import sys

from fastembed import TextEmbedding

model = TextEmbedding(
    "BAAI/bge-small-zh-v1.5", cache_dir=sys.argv[1], local_files_only=True, threads=2
)
print("true", flush=True)
for line in sys.stdin:
    request = json.loads(line)
    texts = request["texts"]
    if request["query"]:
        texts = ["为这个句子生成表示以用于检索相关文章：" + text for text in texts]
    vectors = model.embed(texts, batch_size=32)
    print(json.dumps([vector.tolist() for vector in vectors], allow_nan=False), flush=True)
