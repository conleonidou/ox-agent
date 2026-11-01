Pod::Spec.new do |s|
  s.name           = 'OxCrypto'
  s.version        = '1.0.0'
  s.summary        = 'Device-only encryption for reviewed lead summaries'
  s.description    = 'AES-GCM with a Keychain key that never leaves this iPhone. No networking.'
  s.author         = 'OX Agent'
  s.homepage       = 'https://github.com/conleonidou/ox-agent'
  s.license        = { type: 'Proprietary' }
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files   = '**/*.swift'
end
