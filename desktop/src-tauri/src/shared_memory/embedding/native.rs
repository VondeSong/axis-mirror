use super::{runtime, BATCH, DIMENSIONS};
use fastembed::{
    InitOptionsUserDefined, Pooling, TextEmbedding, TokenizerFiles, UserDefinedEmbeddingModel,
};
use std::{fs, path::Path, time::Duration};

const SNAPSHOT: &str =
    "models--Qdrant--bge-small-zh-v1.5/snapshots/46fbe35fd4374a00fee7de77dfddaeb6dd6a2c59";
const QUERY_PREFIX: &str = "为这个句子生成表示以用于检索相关文章：";

pub(crate) struct Worker(TextEmbedding);

impl Worker {
    pub(crate) fn start(root: &Path, prepare: bool) -> Result<Self, String> {
        let config = runtime::checked_prepared(root).or_else(|error| {
            if prepare {
                runtime::ensure(root)
            } else {
                Err(error)
            }
        })?;
        let snapshot = config.model_cache.join(SNAPSHOT);
        let read = |name: &str| {
            fs::read(snapshot.join(name))
                .map_err(|error| format!("无法读取离线模型 {name}：{error}"))
        };
        let tokenizer = TokenizerFiles {
            tokenizer_file: read("tokenizer.json")?,
            config_file: read("config.json")?,
            special_tokens_map_file: read("special_tokens_map.json")?,
            tokenizer_config_file: read("tokenizer_config.json")?,
        };
        let model = UserDefinedEmbeddingModel::new(read("model_optimized.onnx")?, tokenizer)
            .with_pooling(Pooling::Cls);
        TextEmbedding::try_new_from_user_defined(
            model,
            InitOptionsUserDefined::default()
                .with_max_length(512)
                .with_intra_threads(2),
        )
        .map(Self)
        .map_err(|error| format!("无法启动离线嵌入模型：{error}"))
    }

    pub(crate) fn embed(
        &mut self,
        texts: &[String],
        query: bool,
        _timeout: Duration,
    ) -> Result<Vec<Vec<f32>>, String> {
        if texts.is_empty() || texts.len() > BATCH || texts.iter().any(|text| text.len() > 16_384) {
            return Err("离线嵌入批次超出容量".into());
        }
        let prefixed;
        let inputs = if query {
            prefixed = texts
                .iter()
                .map(|text| format!("{QUERY_PREFIX}{text}"))
                .collect::<Vec<_>>();
            &prefixed
        } else {
            texts
        };
        let vectors = self
            .0
            .embed(inputs, Some(BATCH))
            .map_err(|error| error.to_string())?;
        if vectors.len() != inputs.len()
            || vectors
                .iter()
                .any(|v| v.len() != DIMENSIONS || v.iter().any(|x| !x.is_finite()))
        {
            return Err("离线嵌入向量维度或数值无效".into());
        }
        Ok(vectors)
    }
}
