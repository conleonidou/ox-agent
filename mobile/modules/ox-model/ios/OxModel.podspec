Pod::Spec.new do |s|
  s.name           = 'OxModel'
  s.version        = '1.0.0'
  s.summary        = 'OX on Apple Foundation Models'
  s.description    = 'Apple Intelligence on-device language model for OX answers and bank messages. No networking.'
  s.author         = 'OX'
  s.homepage       = 'https://github.com/conleonidou/ox-agent'
  s.license        = { type: 'Proprietary' }
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  # Present from iOS 26; every use is behind an availability check, so older systems still launch.
  s.weak_frameworks = 'FoundationModels'
  s.source_files   = '**/*.swift'
end
