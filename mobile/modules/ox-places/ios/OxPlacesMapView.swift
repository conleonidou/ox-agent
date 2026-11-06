import ExpoModulesCore
import MapKit

/** One place to pin: its merchant ID, name, position in degrees × 10⁴, and whether it is approximate. */
struct MapPin: Record {
  @Field var id: String = ""
  @Field var title: String = ""
  @Field var latE4: Int = 0
  @Field var lonE4: Int = 0
  @Field var approximate: Bool = false
}

/**
 A key place drawn as a ring (docs/places-map-design.md, section 3; key places decision of
 6 November 2026): its KeyPlace ID, centre in degrees × 10⁴, radius in metres and name. Drawn here
 from local values; nothing is requested for it.
 */
struct MapRing: Record {
  @Field var id: String = ""
  @Field var latE4: Int = 0
  @Field var lonE4: Int = 0
  @Field var radiusM: Double = 0
  @Field var label: String = ""
}

/** A ring's name, placed at its top edge; tapping it opens the key place. */
private final class RingLabelAnnotation: NSObject, MKAnnotation {
  let id: String
  let title: String?
  let coordinate: CLLocationCoordinate2D

  init(_ ring: MapRing) {
    id = ring.id
    title = ring.label
    // About 111,320 m per degree of latitude; the label sits just inside the top of the ring.
    coordinate = CLLocationCoordinate2D(
      latitude: Double(ring.latE4) / 1e4 + ring.radiusM / 111_320, longitude: Double(ring.lonE4) / 1e4)
  }
}

private final class RingLabelView: MKAnnotationView {
  private let label = UILabel()

  override init(annotation: MKAnnotation?, reuseIdentifier: String?) {
    super.init(annotation: annotation, reuseIdentifier: reuseIdentifier)
    label.font = .preferredFont(forTextStyle: .caption1)
    label.adjustsFontForContentSizeCategory = true
    label.textColor = .secondaryLabel
    addSubview(label)
    canShowCallout = false
    collisionMode = .rectangle
    displayPriority = .defaultHigh
    accessibilityTraits = .button
    accessibilityHint = "Opens this key place"
  }

  required init?(coder: NSCoder) { nil }

  override var annotation: MKAnnotation? {
    didSet { configure() }
  }

  func configure() {
    label.text = annotation?.title ?? nil
    label.sizeToFit()
    frame.size = label.bounds.size
    label.frame = bounds
    accessibilityLabel = label.text
  }
}

private final class PlaceAnnotation: NSObject, MKAnnotation {
  let id: String
  let title: String?
  let approximate: Bool
  let coordinate: CLLocationCoordinate2D

  init(_ pin: MapPin) {
    id = pin.id
    title = pin.title
    approximate = pin.approximate
    coordinate = CLLocationCoordinate2D(latitude: Double(pin.latE4) / 1e4, longitude: Double(pin.lonE4) / 1e4)
  }
}

/**
 The home map (docs/places-map-design.md, section 3). Showing it makes iOS fetch Apple map tiles for
 the area on screen; nothing else is asked. The pins are drawn here from local positions and never
 sent: no search, no points of interest, no user location, no Look Around, no directions. The map
 itself is created only after an ALLOW from the map-display check and while "Show the map" is on,
 so no tile is requested before both.
 */
final class OxPlacesMapView: ExpoView, MKMapViewDelegate {
  let onPinPress = EventDispatcher()
  let onRingPress = EventDispatcher()
  private var map: MKMapView?
  private var pins: [MapPin] = []
  private var rings: [MapRing] = []
  private var allowed = false
  private var cornerRadius: CGFloat = 0

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
  }

  /** The card's corner radius as drawn by JavaScript (`radius.card` in places-map.tsx). */
  func setCornerRadius(_ radius: Double) {
    cornerRadius = CGFloat(max(0, radius))
    if let map { applyAttributionMargins(map) }
  }

  /**
   MapKit places the Apple Maps logo (bottom leading) and the Legal link (bottom trailing) inside the
   map's layout margins. HIG Maps: 7 pt at the sides and 10 pt above and below. The card's rounded
   corners would clip them, so the side margins also clear the corner: past `cornerRadius` from the
   side the bottom edge is straight (a continuous corner bends a little further, but by well under a
   point at that distance), and the 10 pt above the bottom keeps the attribution clear of it.
   */
  private func applyAttributionMargins(_ map: MKMapView) {
    map.insetsLayoutMarginsFromSafeArea = false
    let side = cornerRadius + 7
    map.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 10, leading: side, bottom: 10, trailing: side)
  }

  func setDecision(_ decision: [String: String]) {
    allowed = decision["kind"] == "ALLOW" && decision["reason"] == "ALLOWED"
    update()
  }

  func setPins(_ pins: [MapPin]) {
    self.pins = pins.filter { abs($0.latE4) <= 900_000 && abs($0.lonE4) <= 1_800_000 }
    update()
  }

  func setRings(_ rings: [MapRing]) {
    self.rings = rings.filter {
      abs($0.latE4) <= 900_000 && abs($0.lonE4) <= 1_800_000 && $0.radiusM.isFinite && $0.radiusM > 0 && $0.radiusM <= 5_000
    }
    update()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    map?.frame = bounds
  }

  private func update() {
    guard allowed, OxPlacesModule.mapEnabled, !pins.isEmpty else {
      // Removing the view stops every tile request.
      map?.removeFromSuperview()
      map = nil
      return
    }
    let map = self.map ?? makeMap()
    map.removeAnnotations(map.annotations)
    map.removeOverlays(map.overlays)
    for ring in rings {
      let circle = MKCircle(
        center: CLLocationCoordinate2D(latitude: Double(ring.latE4) / 1e4, longitude: Double(ring.lonE4) / 1e4),
        radius: ring.radiusM)
      map.addOverlay(circle, level: .aboveRoads)
    }
    map.addAnnotations(rings.map(RingLabelAnnotation.init))
    let annotations = pins.map(PlaceAnnotation.init)
    map.addAnnotations(annotations)
    if annotations.count == 1 {
      map.setRegion(MKCoordinateRegion(center: annotations[0].coordinate, latitudinalMeters: 800, longitudinalMeters: 800), animated: false)
    } else {
      map.showAnnotations(annotations, animated: false)
    }
  }

  private func makeMap() -> MKMapView {
    let map = MKMapView(frame: bounds)
    let configuration = MKStandardMapConfiguration(elevationStyle: .flat, emphasisStyle: .muted)
    configuration.pointOfInterestFilter = .excludingAll
    configuration.showsTraffic = false
    map.preferredConfiguration = configuration
    map.showsUserLocation = false
    map.isPitchEnabled = false
    map.isRotateEnabled = false
    map.showsCompass = false
    map.delegate = self
    applyAttributionMargins(map)
    map.register(MKMarkerAnnotationView.self, forAnnotationViewWithReuseIdentifier: "place")
    map.register(RingLabelView.self, forAnnotationViewWithReuseIdentifier: "ring")
    addSubview(map)
    self.map = map
    return map
  }

  /** A subtle monochrome ring: a thin ink line over a faint fill, so the pins stay the focus. */
  func mapView(_ mapView: MKMapView, rendererFor overlay: MKOverlay) -> MKOverlayRenderer {
    guard let circle = overlay as? MKCircle else { return MKOverlayRenderer(overlay: overlay) }
    let renderer = MKCircleRenderer(circle: circle)
    renderer.strokeColor = UIColor.label.withAlphaComponent(0.35)
    renderer.fillColor = UIColor.label.withAlphaComponent(0.05)
    renderer.lineWidth = 1
    return renderer
  }

  func mapView(_ mapView: MKMapView, viewFor annotation: MKAnnotation) -> MKAnnotationView? {
    if let ring = annotation as? RingLabelAnnotation {
      let view = mapView.dequeueReusableAnnotationView(withIdentifier: "ring", for: ring) as! RingLabelView
      view.annotation = ring
      return view
    }
    guard let place = annotation as? PlaceAnnotation else { return nil }
    let view = mapView.dequeueReusableAnnotationView(withIdentifier: "place", for: place) as! MKMarkerAnnotationView
    // Monochrome, as the rest of OX: ink marker, the place's initial in the background colour. An
    // approximate position (one visit) is grey, so it reads as less certain than an anchor.
    view.markerTintColor = place.approximate ? .systemGray : .label
    view.glyphTintColor = .systemBackground
    view.glyphText = place.title.flatMap { $0.first.map { String($0).uppercased() } }
    view.titleVisibility = .adaptive
    view.displayPriority = .required
    view.accessibilityValue = place.approximate ? "Approximate location" : nil
    view.accessibilityHint = "Opens this place"
    return view
  }

  func mapView(_ mapView: MKMapView, didSelect annotation: MKAnnotation) {
    if let ring = annotation as? RingLabelAnnotation {
      mapView.deselectAnnotation(annotation, animated: false)
      onRingPress(["id": ring.id])
      return
    }
    guard let place = annotation as? PlaceAnnotation else { return }
    mapView.deselectAnnotation(annotation, animated: false)
    onPinPress(["id": place.id])
  }
}
