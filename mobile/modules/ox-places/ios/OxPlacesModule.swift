import CoreLocation
import ExpoModulesCore
import MapKit

/**
 Shops near a visit (docs/place-lookup-design.md, sections 4.1–4.6), the home map
 (OxPlacesMapView, docs/places-map-design.md), its pin picker (OxPlacesPinPickerView, decision G7)
 and the person's own search in that picker (`searchPlaces`, decision G8). The only OX code allowed to use MapKit. It sends Apple Maps one position and a radius, nothing else, and only with an ALLOW decision
 from the deterministic place-lookup check in JavaScript; it checks that decision and the request's
 bounds again here. Results are reduced to name, category and distance.
 */
public class OxPlacesModule: Module {
  private static let offKey = "ox.places.off"
  /** "Find key places" is off until turned on, so this key records "on" (docs/key-places-design.md, K6). */
  private static let landmarksOnKey = "ox.places.landmarks.on"
  private static let mapOffKey = "ox.places.map.off"
  /** The person's "Show the map" switch; on unless turned off (docs/places-map-design.md, section 5). */
  static var mapEnabled: Bool { !UserDefaults.standard.bool(forKey: mapOffKey) }
  private static let maxResults = 5
  /** More than shops: one campus can return several departments (docs/key-places-design.md, section 4.3). */
  private static let maxLandmarks = 10
  private static let maxName = 120
  /** Fixed in code; never configurable and never chosen by a model (section 4.3). */
  private static let categories: [MKPointOfInterestCategory] = [
    .store, .foodMarket, .pharmacy, .bakery, .cafe, .restaurant, .brewery, .winery, .gasStation, .fitnessCenter,
  ]

  /** Fixed in code; never configurable and never chosen by a model (docs/key-places-design.md, 4.2). */
  /// `.conventionCenter` exists only from iOS 18; on older systems the other three are looked up.
  private static let landmarkCategories: [MKPointOfInterestCategory: String] = {
    var categories: [MKPointOfInterestCategory: String] = [.university: "university", .airport: "airport", .stadium: "stadium"]
    if #available(iOS 18.0, *) { categories[.conventionCenter] = "conventionCenter" }
    return categories
  }()
  private static let landmarkRadiusM: CLLocationDistance = 1_500

  /** The person's own search in the Move pin picker (docs/places-map-design.md, decision G8). */
  private static let maxSearchResults = 8
  private static let maxQuery = 80
  private static let maxSubtitle = 160
  /** The only widths of area a search may name, in metres (PLACE_SEARCH_POLICY.spansM). */
  private static let searchSpansM: Set<Int> = [5_000, 20_000, 100_000, 400_000]
  /** The search in flight and its caller, so a new search cancels it. Used on the main queue only. */
  private var search: MKLocalSearch?
  private var searching: Promise?

  public func definition() -> ModuleDefinition {
    Name("OxPlaces")

    /** The person's "Name nearby shops" switch; on unless turned off. */
    Function("enabled") { () -> Bool in
      !UserDefaults.standard.bool(forKey: Self.offKey)
    }

    Function("setEnabled") { (on: Bool) in
      if on {
        UserDefaults.standard.removeObject(forKey: Self.offKey)
      } else {
        UserDefaults.standard.set(true, forKey: Self.offKey)
      }
    }

    Function("mapEnabled") { () -> Bool in
      Self.mapEnabled
    }

    Function("setMapEnabled") { (on: Bool) in
      if on {
        UserDefaults.standard.removeObject(forKey: Self.mapOffKey)
      } else {
        UserDefaults.standard.set(true, forKey: Self.mapOffKey)
      }
    }

    /** The person's "Find key places" switch; off until turned on. */
    Function("landmarksEnabled") { () -> Bool in
      UserDefaults.standard.bool(forKey: Self.landmarksOnKey)
    }

    Function("setLandmarksEnabled") { (on: Bool) in
      if on {
        UserDefaults.standard.set(true, forKey: Self.landmarksOnKey)
      } else {
        UserDefaults.standard.removeObject(forKey: Self.landmarksOnKey)
      }
    }

    /** The home map; it draws nothing and fetches nothing without an ALLOW decision. */
    View(OxPlacesMapView.self) {
      Events("onPinPress", "onRingPress")
      Prop("decision") { (view: OxPlacesMapView, decision: [String: String]) in
        view.setDecision(decision)
      }
      Prop("pins") { (view: OxPlacesMapView, pins: [MapPin]) in
        view.setPins(pins)
      }
      Prop("cornerRadius") { (view: OxPlacesMapView, radius: Double) in
        view.setCornerRadius(radius)
      }
      Prop("rings") { (view: OxPlacesMapView, rings: [MapRing]) in
        view.setRings(rings)
      }
    }

    /**
     The pin picker (docs/places-map-design.md, decision G7): behind the same ALLOW decision and
     "Show the map" switch as the home map, and it fetches map tiles only.
     */
    View(OxPlacesPinPickerView.self) {
      Events("onCentreChange")
      Prop("decision") { (view: OxPlacesPinPickerView, decision: [String: String]) in
        view.setDecision(decision)
      }
      Prop("start") { (view: OxPlacesPinPickerView, start: PickerStart) in
        view.setStart(start)
      }
      Prop("cornerRadius") { (view: OxPlacesPinPickerView, radius: Double) in
        view.setCornerRadius(radius)
      }
    }

    /**
     Landmarks near one anchor (docs/key-places-design.md, section 4): only with an ALLOW from the
     landmark-lookup check and while "Find key places" is on. Apple Maps receives the rounded anchor
     and the fixed 1,500 m radius, nothing else; results are reduced to name, category and rounded point.
     */
    AsyncFunction("nearbyLandmarks") { (decision: [String: String], latE4: Int, lonE4: Int, promise: Promise) in
      guard decision["kind"] == "ALLOW", decision["reason"] == "ALLOWED" else {
        promise.reject("ERR_NOT_ALLOWED", "The landmark-lookup check did not allow this request")
        return
      }
      guard UserDefaults.standard.bool(forKey: Self.landmarksOnKey), abs(latE4) <= 900_000, abs(lonE4) <= 1_800_000 else {
        promise.reject("ERR_INVALID_REQUEST", "Find key places is off or the anchor is out of bounds")
        return
      }
      let center = CLLocationCoordinate2D(latitude: Double(latE4) / 1e4, longitude: Double(lonE4) / 1e4)
      let request = MKLocalPointsOfInterestRequest(center: center, radius: Self.landmarkRadiusM)
      request.pointOfInterestFilter = MKPointOfInterestFilter(including: Array(Self.landmarkCategories.keys))
      MKLocalSearch(request: request).start { response, error in
        if let error = error as? MKError, error.code == .placemarkNotFound {
          promise.resolve([[String: Any]]())
          return
        }
        guard let items = response?.mapItems else {
          promise.reject("ERR_LOOKUP_FAILED", "Apple Maps did not answer")
          return
        }
        let origin = CLLocation(latitude: center.latitude, longitude: center.longitude)
        let found: [(distance: Double, value: [String: Any])] = items.compactMap { item in
          guard let name = item.name?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty,
            let category = item.pointOfInterestCategory.flatMap({ Self.landmarkCategories[$0] }),
            let location = Self.location(of: item)
          else { return nil }
          return (
            origin.distance(from: location),
            [
              "name": String(name.prefix(Self.maxName)),
              "category": category,
              "latE4": Int((location.coordinate.latitude * 1e4).rounded()),
              "lonE4": Int((location.coordinate.longitude * 1e4).rounded()),
            ]
          )
        }
        promise.resolve(found.sorted { $0.distance < $1.distance }.prefix(Self.maxLandmarks).map(\.value))
      }
    }

    /**
     The person's own search in the Move pin picker (docs/places-map-design.md, decision G8): only
     with an ALLOW from the place-search check and while "Show the map" is on. Apple Maps receives
     the words the person typed and the coarse area the map shows (its centre rounded to 2 decimals
     and one of four fixed widths), nothing else: no user location, no geocoder, no place of OX's.
     Answers are reduced to a name, an address line and a point rounded to 4 decimals, at most 8, in
     Apple Maps' order. Nothing is cached or kept here; a new search cancels the one in flight.
     */
    AsyncFunction("searchPlaces") { (decision: [String: String], query: String, latE2: Int, lonE2: Int, spanM: Int, promise: Promise) in
      guard decision["kind"] == "ALLOW", decision["reason"] == "ALLOWED" else {
        promise.reject("ERR_NOT_ALLOWED", "The place-search check did not allow this request")
        return
      }
      let words = query.trimmingCharacters(in: .whitespacesAndNewlines)
      guard Self.mapEnabled, !words.isEmpty, words.utf16.count <= Self.maxQuery,
        abs(latE2) <= 9_000, abs(lonE2) <= 18_000, Self.searchSpansM.contains(spanM)
      else {
        promise.reject("ERR_INVALID_REQUEST", "Show the map is off or the search is out of bounds")
        return
      }
      self.search?.cancel()
      self.searching?.reject("ERR_CANCELLED", "A newer search replaced this one")
      let request = MKLocalSearch.Request()
      request.naturalLanguageQuery = words
      request.resultTypes = [.address, .pointOfInterest]
      request.region = MKCoordinateRegion(
        center: CLLocationCoordinate2D(latitude: Double(latE2) / 1e2, longitude: Double(lonE2) / 1e2),
        latitudinalMeters: CLLocationDistance(spanM), longitudinalMeters: CLLocationDistance(spanM))
      let search = MKLocalSearch(request: request)
      self.search = search
      self.searching = promise
      search.start { [self] response, error in
        // The handler runs on the main queue. A cancelled search was already answered above.
        guard self.search === search else { return }
        self.search = nil
        self.searching = nil
        if let error = error as? MKError, error.code == .placemarkNotFound {
          promise.resolve([[String: Any]]())
          return
        }
        guard let items = response?.mapItems else {
          promise.reject("ERR_SEARCH_FAILED", "Apple Maps did not answer")
          return
        }
        let found: [[String: Any]] = items.compactMap { item in
          guard let name = item.name?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty,
            let location = Self.location(of: item), CLLocationCoordinate2DIsValid(location.coordinate)
          else { return nil }
          return [
            "title": String(name.prefix(Self.maxName)),
            "subtitle": String(Self.addressLine(of: item).prefix(Self.maxSubtitle)),
            "latE4": Int((location.coordinate.latitude * 1e4).rounded()),
            "lonE4": Int((location.coordinate.longitude * 1e4).rounded()),
          ]
        }
        promise.resolve(Array(found.prefix(Self.maxSearchResults)))
      }
    }
    .runOnQueue(.main)

    AsyncFunction("nearbyShops") { (decision: [String: String], lat: Double, lon: Double, radiusM: Int, promise: Promise) in
      guard decision["kind"] == "ALLOW", decision["reason"] == "ALLOWED" else {
        promise.reject("ERR_NOT_ALLOWED", "The place-lookup check did not allow this request")
        return
      }
      guard !UserDefaults.standard.bool(forKey: Self.offKey),
        (30...150).contains(radiusM),
        lat.isFinite, lon.isFinite, abs(lat) <= 90, abs(lon) <= 180
      else {
        promise.reject("ERR_INVALID_REQUEST", "The place lookup is off or out of bounds")
        return
      }
      let center = CLLocationCoordinate2D(latitude: lat, longitude: lon)
      let request = MKLocalPointsOfInterestRequest(center: center, radius: CLLocationDistance(radiusM))
      request.pointOfInterestFilter = MKPointOfInterestFilter(including: Self.categories)
      MKLocalSearch(request: request).start { response, error in
        if let error = error as? MKError, error.code == .placemarkNotFound {
          promise.resolve([[String: Any]]())
          return
        }
        guard let items = response?.mapItems else {
          promise.reject("ERR_LOOKUP_FAILED", "Apple Maps did not answer")
          return
        }
        let origin = CLLocation(latitude: lat, longitude: lon)
        let shops: [[String: Any]] = items.compactMap { item in
          guard let name = item.name?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty,
            let location = Self.location(of: item)
          else { return nil }
          return [
            "name": String(name.prefix(Self.maxName)),
            "category": item.pointOfInterestCategory?.rawValue ?? "",
            "distanceM": origin.distance(from: location).rounded(),
          ]
        }
        .sorted { ($0["distanceM"] as! Double) < ($1["distanceM"] as! Double) }
        promise.resolve(Array(shops.prefix(Self.maxResults)))
      }
    }
  }

  /** A map item's address as one line, for the person to tell two answers apart; empty when it has none. */
  private static func addressLine(of item: MKMapItem) -> String {
    let line: String?
    if #available(iOS 26.0, *) {
      line = item.address?.shortAddress ?? item.address?.fullAddress
    } else {
      line = item.placemark.title
    }
    return (line ?? "").components(separatedBy: .whitespacesAndNewlines).filter { !$0.isEmpty }.joined(separator: " ")
  }

  private static func location(of item: MKMapItem) -> CLLocation? {
    if #available(iOS 26.0, *) { return item.location }
    return item.placemark.location
  }
}
