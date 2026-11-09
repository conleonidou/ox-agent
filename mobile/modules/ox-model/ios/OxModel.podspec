Pod::Spec.new do |s|
  s.name           = 'OxModel'
  s.version        = '1.0.0'
  s.summary        = 'OX on-device language model'
  s.description    = 'On-device language model for OX answers and bank messages: the system model or the bundled OX model. No networking.'
  s.author         = 'OX'
  s.homepage       = 'https://github.com/conleonidou/ox-agent'
  s.license        = { type: 'Proprietary' }
  # MLX needs iOS 17 to build; the OX model itself runs from iOS 27 (docs/ox-model-design.md).
  s.platforms      = { :ios => '17.0' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  # Present from iOS 26; every use is behind an availability check, so older systems still launch.
  s.weak_frameworks = 'FoundationModels'
  s.user_target_xcconfig = { 'OTHER_LDFLAGS' => '$(inherited) -weak_framework FoundationModels' }
  s.source_files   = '**/*.swift'
  # The OX model's weights, fetched by scripts/fetch_model.py; absent in builds without them.
  s.resource_bundles = { 'OXModel' => ['OXModel/*'] }

  # Exact versions or one exact commit, reviewed in docs/ox-model-design.md (owner decisions M1, M4
  # and M10: mlx-swift-lm at the commit that added LFM3, reviewed 9 November 2026).
  spm_dependency(s,
    url: 'https://github.com/ml-explore/mlx-swift-lm',
    requirement: { kind: 'revision', revision: 'c48e55e908b24fc8e54b3bc7db3ef33c965ec60e' },
    products: ['MLXLLM', 'MLXLMCommon', 'MLXFoundationModels', 'MLXHuggingFace'])
  spm_dependency(s,
    url: 'https://github.com/huggingface/swift-transformers',
    requirement: { kind: 'exactVersion', version: '1.4.0' },
    products: ['Tokenizers'])
end
