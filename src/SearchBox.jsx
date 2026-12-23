import { useState } from 'react'
import './SearchBox.css'

export default function SearchBox({ onSearch, onCurrentLocation, loading }) {
  const [city, setCity] = useState('')

  const handleSubmit = (event) => {
    event.preventDefault()
    const searchTerm = city.trim()
    if (searchTerm) onSearch(searchTerm)
  }

  return (
    <div className="search-actions">
      <form className="search-box" onSubmit={handleSubmit} role="search">
        <span className="search-icon" aria-hidden="true">⌕</span>
        <input
          aria-label="Search a city"
          autoComplete="off"
          placeholder="Search any city..."
          value={city}
          onChange={(event) => setCity(event.target.value)}
        />
        <button className="search-submit" type="submit" disabled={loading || !city.trim()} aria-label="Search weather">
          <span aria-hidden="true">→</span>
        </button>
      </form>
      <button className="location-button" type="button" onClick={onCurrentLocation} disabled={loading}>
        <span aria-hidden="true">⌖</span>
        <span>My location</span>
      </button>
    </div>
  )
}
