require 'json'

package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))

Pod::Spec.new do |s|
  s.name           = 'DosoRobotWifi'
  s.version        = package['version']
  s.summary        = 'DOSO robot Wi-Fi hotspot join and LAN discovery module for iOS'
  s.description    = 'Provides NEHotspotConfiguration robot hotspot joining and local network discovery for DOSO App.'
  s.author         = 'DOSO Robotics'
  s.homepage       = 'https://dosorobotics.com'
  s.platforms      = { :ios => '15.1' }
  s.source         = { :git => '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }

  s.frameworks   = 'Network', 'NetworkExtension', 'CoreLocation'
  s.source_files = '**/*.{h,m,mm,swift}'
end
